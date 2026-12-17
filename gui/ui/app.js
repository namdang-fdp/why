// WHY GUI. One window, one job: read the diff of each worktree and its pull requests.
// The review is the `why __review` child (see src-tauri); this file draws what it says.
import * as be from "./backend.js";
import { loadIcons, fileIcon, folderIcon } from "./icons.js";
import { S, $, esc, api, toast, persist, applySettings, isLight, closeOverlay, DEFAULTS, home } from "./state.js";
import { renderStart, openProjects, openFinder, openGrep, openWorktrees, openSettings, openHelp, openFinish, openCleanup } from "./dialogs.js";
import { bug } from "./mascot.js";

const LETTER = { modified: "M", added: "A", deleted: "D", renamed: "R", binary: "B" };
const same = (a) => (l) => l.kind === a.kind && l.new === a.new && l.old === a.old;
const ancestors = (p) => { const a = [], parts = p.split("/").slice(0, -1); parts.forEach((_, i) => a.push(parts.slice(0, i + 1).join("/"))); return a; };
const reduced = () => document.documentElement.dataset.motion === "reduced" || matchMedia("(prefers-reduced-motion: reduce)").matches;
const rowPx = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--row")) || 20;

// ---------- wire: lines from the why child ----------
function onWire({ key, line }) {
  if (key !== S.review?.key) return;
  let m;
  try { m = JSON.parse(line); } catch { return; }
  // The child repeats a push whenever anything stirs; skip the ones that say nothing new.
  const k = m.type + (m.type === "file" ? m.path : "");
  if (S.raw.get(k) === line) return;
  S.raw.set(k, line);
  if (m.type === "files") onFiles(m);
  else if (m.type === "file") onFile(m);
  else if (m.type === "noted" && !m.ok) toast(m.why || "Could not save the comment");
  else if (m.type === "fresh") onFresh(m);
  else if (m.type === "written") onWritten(m);
  // From the app itself, not the child: the core speaks another protocol. Kept on screen, not only toasted.
  else if (m.type === "error") { S.loading = false; S.plainErr = m.message; toast(m.message); renderAll(); }
}

function onFiles(m) {
  const first = S.files.length === 0, gone = S.view && S.view.status !== "plain" && !m.files.some((f) => f.path === S.view.path);
  S.loading = false;
  S.files = m.files;
  if (first) {
    const n = new Map();
    for (const f of S.files) for (const d of ancestors(f.path)) n.set(d, (n.get(d) || 0) + 1);
    for (const [d, c] of n) if (c <= 40) S.open.add(d);
  }
  if (gone) { S.view = null; S.curPath = null; }
  if (!S.curPath) openFile(S.files[0]?.path);
  renderAll();
  clearTimeout(S.extra);
  S.extra = setTimeout(refreshExtra, 1500);
}

function onFile(m) {
  if (m.path !== S.curPath) return;
  if (S.want?.path === m.path) {
    const { line, old } = S.want, idx = m.lines.findIndex((l) => (old ? l.kind === "del" && l.old === line : l.kind !== "del" && l.new === line));
    S.want = null;
    if (idx < 0) return openPlain(m.path, line);
    S.view = m; S.cur = idx; S.enter = true;
    renderMain(); renderStatus(); reveal(true);
    return;
  }
  const prev = S.view?.path === m.path && S.view.status !== "plain" ? S.view.lines[S.cur] : null;
  const drafting = S.composer != null && S.view?.path === m.path ? S.view.lines[S.composer] : null;
  const fresh = S.view?.path !== m.path;
  S.view = m;
  if (S.composer != null) {
    S.composer = drafting ? m.lines.findIndex(same(drafting)) : -1;
    if (S.composer < 0) { S.composer = null; S.draft = ""; S.focus = "diff"; toast("That line moved"); }
  }
  S.cur = prev ? Math.max(0, m.lines.findIndex(same(prev))) : (S.cursors.get(S.review.key + "\0" + m.path) ?? 0);
  S.cur = Math.min(S.cur, Math.max(0, m.lines.length - 1));
  if (fresh) S.enter = true;
  renderMain();
  renderStatus();
  be.log(`rendered ${S.els.length} rows of ${m.path} (${m.lines.length} lines, ${m.notes.length} notes)`);
}

async function refreshExtra() {
  const r = S.review;
  if (!r || S.screen !== "review") return;
  loadRisk();
  const [trees, all] = await Promise.all([
    be.call("list_worktrees", { repo: S.repo }).catch(() => null),
    r.kind === "worktree" ? be.call("list_files", { worktree: r.cwd }).catch(() => null) : null,
  ]);
  if (r !== S.review) return;
  if (trees) { S.worktrees = trees.trees; S.base = trees.base; }
  if (all) S.allFiles = all;
  renderSidebar(); renderTree();
}

// ---------- repo, worktree, pull request ----------
async function openPath(path) {
  const r = await be.call("repo_of", { path });
  if (!r) return toast("Not a git repository");
  await openRepo(r.repo, r.worktree);
}

async function openRepo(repo, wt) {
  const { trees, base } = await be.call("list_worktrees", { repo });
  S.repo = repo; S.worktrees = trees; S.base = base; S.prs = []; S.prsErr = "";
  S.saved.recent = [repo, ...S.saved.recent.filter((r) => r !== repo)].slice(0, 8);
  S.screen = "review"; S.enterLists = true;
  const pick = [wt, S.saved.last[repo], trees[0]?.path].find((p) => p && trees.some((t) => t.path === p));
  await selectWorktree(pick);
}

function resetReview() {
  Object.assign(S, { files: [], allFiles: [], view: null, curPath: null, cur: 0, composer: null, search: null, draft: "", want: null, focus: "diff", q: "", enter: true, threads: [], composerReply: null, copyNext: false, freshGo: 0, plainErr: "" });
  S.fresh = { total: 0, files: {}, path: "", rows: new Set() };
  S.risk = new Map();
  S.raw.clear(); S.open.clear();
}

async function startReview() {
  const r = S.review;
  resetReview(); S.loading = true;
  S.wcur = Math.max(0, S.worktrees.findIndex((t) => t.path === r.key));
  renderAll();
  await be.call("open_review", { cwd: r.cwd, key: r.key, base: r.base, target: r.target }).catch((e) => { S.loading = false; toast(String(e)); renderAll(); });
  if (r.kind === "worktree") be.call("list_files", { worktree: r.cwd }).then((a) => { if (S.review === r) { S.allFiles = a; renderTree(); } }).catch(() => {});
}

async function selectWorktree(path, scope) {
  if (!path) return;
  const t = S.worktrees.find((w) => w.path === path);
  const fork = S.base && t?.branch && t.branch !== S.base ? await be.call("fork_point", { worktree: path, base: S.base }) : null;
  const want = scope ?? S.saved.scope[path] ?? (fork ? "branch" : "uncommitted");
  const use = fork ? want : "uncommitted";
  S.review = { kind: "worktree", key: path, cwd: path, fork, scope: use, base: use === "branch" ? fork : null, target: null };
  S.saved.last[S.repo] = path; S.scrollW = true;
  persist();
  await startReview();
  if (!S.prs.length) loadPrs();
  if (S.staleRepo !== S.repo) { S.staleRepo = S.repo; loadStale(); }
}

async function loadPrs() {
  try { S.prs = JSON.parse(await be.call("list_prs", { worktree: S.repo })); S.prsErr = ""; }
  catch (e) { S.prs = []; S.prsErr = /auth/i.test(String(e)) ? "gh is not signed in" : "No pull requests"; }
  renderSidebar();
}

async function loadStale() {
  if (!S.repo) return;
  const repo = S.repo;
  try {
    const r = await be.call("stale_worktrees", { repo });
    if (repo === S.repo) { S.stale = new Map(r.stale.map((t) => [t.path, t.reason])); renderSidebar(); }
  } catch { /* gh missing or not signed in: no tags */ }
}

async function refreshWorktrees() {
  const t = await be.call("list_worktrees", { repo: S.repo }).catch(() => null);
  if (t) { S.worktrees = t.trees; S.base = t.base; }
  renderSidebar();
  loadStale();
}

// The core polls only the tree on screen: pull requests, other worktrees and
// a pushed PR head come from here, on R, the button, or the window coming back.
let lastAll = 0;
async function refreshAll(loud) {
  if (S.screen !== "review" || !S.repo || (!loud && Date.now() - lastAll < 10000)) return;
  lastAll = Date.now();
  const r = S.review;
  await Promise.all([refreshWorktrees(), loadPrs()]);
  const p = r?.kind === "pr" && r === S.review ? S.prs.find((x) => x.number === r.pr.number) : null;
  if (p && p.headRefOid !== r.pr.headRefOid) {
    // Drafts are keyed to the head they were written on: keep that head on screen.
    if (drafts().length) return toast(`#${p.number} has new commits; finish your review to see them`);
    toast(`#${p.number} has new commits`);
    return openPr(p, true);
  }
  if (loud) toast("Refreshed");
}

async function loadThreads() {
  const r = S.review;
  if (r?.kind !== "pr") return;
  try { const t = await be.call("pr_threads", { repo: S.repo, number: r.pr.number }); if (S.review === r) { S.threads = t; renderTree(); if (S.view) renderDiff(); renderStatus(); } }
  catch (e) { toast(String(e)); }
}

async function loadRisk() {
  const r = S.review;
  if (!r) return;
  const res = await be.call("risk", { cwd: r.cwd, base: r.base, target: r.target }).catch(() => null);
  if (!res || r !== S.review) return;
  const paths = S.files.map((f) => f.path), found = new Map();
  let cur = null;
  for (const line of res.text.split("\n")) {
    if (/^ \S/.test(line)) {
      const rest = line.slice(1), p = paths.find((x) => rest.startsWith(x + "  "));
      cur = p ? { summary: rest.slice(p.length).trim(), places: [] } : null;
      if (p) found.set(p, cur);
    } else if (cur) {
      const m = /^\s+(\d+)\s+(\S)\s/.exec(line);
      if (m) cur.places.push({ line: +m[1], added: m[2] === "+" }); else if (!line.trim()) cur = null;
    }
  }
  S.risk = found;
  renderTree(); renderStatus();
}

async function openPr(p, again) {
  if (!again && S.review?.key === "pr:" + p.number) return;
  S.review = { kind: "pr", key: "pr:" + p.number, cwd: S.repo, pr: p, base: null, target: null };
  resetReview(); S.loading = true; renderAll();
  try {
    const refs = await be.call("pr_refs", { repo: S.repo, number: p.number, baseRef: p.baseRefName, baseOid: p.baseRefOid, headOid: p.headRefOid });
    if (S.review.pr !== p) return;
    Object.assign(S.review, refs);
  } catch (e) { toast(String(e)); S.loading = false; return selectWorktree(S.saved.last[S.repo] || S.worktrees[0]?.path); }
  await startReview();
  loadThreads();
}

const setScope = (scope) => { const r = S.review; if (r?.kind !== "worktree" || !r.fork || r.scope === scope) return; S.saved.scope[r.key] = scope; selectWorktree(r.key, scope); };

let wtimer;
// `]w` and `[w`: the next and previous worktree. The pick is applied after a pause, so
// holding the key walks the list without starting a review for every step.
function cycleWorktree(dir) {
  const ws = S.worktrees;
  if (ws.length < 2) return;
  const here = S.review?.kind === "pr" ? S.saved.last[S.repo] : S.review?.key;
  let i = S.wpend ?? Math.max(0, ws.findIndex((w) => w.path === here));
  for (let k = 0; k < ws.length; k++) { i = (i + dir + ws.length) % ws.length; if (ws[i].available) break; }
  S.wpend = i; S.wcur = i; S.scrollW = true;
  renderSidebar();
  if (!S.ui.sidebar) toast(ws[i].branch || ws[i].path.split("/").at(-1));
  clearTimeout(wtimer);
  wtimer = setTimeout(() => { S.wpend = null; selectWorktree(ws[i].path); }, 220);
}

function showReview() { S.screen = "review"; renderAll(); }
function showStart() { S.screen = "start"; renderAll(); renderStart(); }

// ---------- files ----------
function openFile(path, line, reveal, old) {
  if (!path) return;
  if (S.view) S.cursors.set(S.review.key + "\0" + S.view.path, S.cur);
  S.curPath = path; S.composer = null; S.draft = ""; S.plainErr = ""; S.composerReply = null;
  S.raw.delete("file" + path);
  if (reveal) ancestors(path).forEach((d) => S.open.add(d));
  if (!S.files.some((f) => f.path === path)) {
    if (S.review.kind === "pr") { toast("Not in this pull request"); S.curPath = S.view?.path ?? null; return; }
    return openPlain(path, line);
  }
  if (S.view?.path !== path) { S.view = null; S.enter = true; }
  S.want = line ? { path, line, old } : null;
  be.send({ type: "open", path });
  renderMain(); renderTree(); renderStatus();
}

async function openPlain(path, line) {
  S.curPath = path; S.view = null; S.enter = true; S.plainErr = "";
  const cwd = S.review.cwd;
  renderMain(); renderTree(); renderStatus();
  let text;
  try { text = await be.call("read_file", { worktree: cwd, path }); }
  catch (e) { if (S.curPath === path) { S.plainErr = String(e); renderMain(); } return; }
  if (S.curPath !== path || S.review.cwd !== cwd) return;
  const rows = text.split("\n");
  if (rows.at(-1) === "") rows.pop();
  const lines = rows.slice(0, 6000).map((t, i) => ({ kind: "context", old: i + 1, new: i + 1, text: t, runs: [] }));
  S.view = { path, status: "plain", lines, hunks: [], notes: [] };
  S.cur = Math.min(Math.max(0, (line || 1) - 1), Math.max(0, lines.length - 1));
  renderMain(); renderStatus(); reveal(true);
}

// ---------- notes: the child's in a worktree; drafts and GitHub threads in a pull request ----------
const draftKey = () => `${S.repo}|pr:${S.review.pr.number}|${S.review.pr.headRefOid}`;
const drafts = () => (S.review?.kind === "pr" ? S.saved.drafts[draftKey()] || [] : []);
function prNotes(path) {
  const out = drafts().filter((d) => d.path === path).map((d) => ({ id: "d" + d.id, did: d.id, line: d.line, removed: d.side === "LEFT", body: d.body, state: "draft" }));
  const mine = S.threads.filter((c) => c.path === path);
  for (const r of mine.filter((c) => !c.in_reply_to_id)) {
    out.push({ id: "g" + r.id, github: true, root: r.id, line: r.line ?? 0, removed: r.side === "LEFT", outdated: r.line == null, thread: [r, ...mine.filter((c) => c.in_reply_to_id === r.id).sort((a, b) => a.id - b.id)] });
  }
  return out;
}
const viewNotes = () => (!S.view ? [] : S.review?.kind === "pr" ? prNotes(S.view.path) : S.view.notes);
const commentCount = (f) => (!f ? 0 : S.review?.kind === "pr" ? prNotes(f.path).length : f.comments);
const pendingCount = () => (S.review?.kind === "pr" ? drafts().length : S.files.reduce((a, f) => a + f.comments, 0));

// ---------- fresh since the mark, viewed, weak tests ----------
const vkey = () => S.repo + "|" + S.review?.key;
const sig = (f) => `${f.status}:${f.added}:${f.removed}`;
const isViewed = (f) => S.saved.viewed[vkey()]?.[f.path] === sig(f) && !S.fresh.files[f.path];

function toggleViewed(path) {
  const f = S.files.find((x) => x.path === path);
  if (!f) return;
  const m = (S.saved.viewed[vkey()] ||= {});
  if (isViewed(f)) delete m[path]; else m[path] = sig(f);
  const keys = Object.keys(S.saved.viewed);
  if (keys.length > 40) delete S.saved.viewed[keys[0]];
  persist(); renderTree(); renderStatus();
}

function jumpUnviewed(dir) {
  const list = S.files;
  if (!list.length) return;
  const i = list.findIndex((f) => f.path === S.curPath);
  for (let k = 1; k <= list.length; k++) {
    const f = list[(i + dir * k + list.length * 2) % list.length];
    if (!isViewed(f)) return openFile(f.path, null, true);
  }
  toast("All viewed");
}

function onFresh(m) {
  S.fresh = { total: m.total, files: m.files, path: m.path, rows: new Set(m.rows) };
  if (S.freshGo && m.path === S.curPath && m.rows.length) {
    S.cur = S.freshGo > 0 ? Math.min(...m.rows) : Math.max(...m.rows);
    S.freshGo = 0;
    renderDiff(); reveal(true);
  } else if (S.view?.path === m.path) renderDiff();
  renderTree(); renderStatus();
}

const markNow = () => (S.review?.kind === "worktree" ? (be.send({ type: "mark" }), toast("Marked")) : toast("Marks are for worktrees"));
const dropMark = () => (S.review?.kind === "worktree" ? (be.send({ type: "unmark" }), toast("Mark dropped")) : null);

function jumpFresh(dir) {
  const rows = S.fresh.path === S.curPath ? [...S.fresh.rows].sort((a, b) => a - b) : [];
  const here = dir > 0 ? rows.find((r) => r > S.cur) : [...rows].reverse().find((r) => r < S.cur);
  if (here != null) return moveTo(here, true);
  const n = S.files.length, i = S.files.findIndex((f) => f.path === S.curPath);
  const order = S.files.map((f, k) => [f, (k - i + n) % n]).filter(([f]) => S.fresh.files[f.path] && f.path !== S.curPath).sort((a, b) => (dir > 0 ? a[1] - b[1] : b[1] - a[1]));
  if (!order.length) return toast(S.fresh.total ? "No more" : "Nothing new since the mark");
  S.freshGo = dir;
  openFile(order[0][0].path, null, true);
}

function jumpRisk(dir) {
  const n = S.files.length, i = S.files.findIndex((f) => f.path === S.curPath);
  const order = S.files.map((f, k) => [f, ((k - i + n) % n) || n]).filter(([f]) => S.risk.has(f.path)).sort((a, b) => (dir > 0 ? a[1] - b[1] : b[1] - a[1]));
  if (!order.length) return toast("No weakened tests");
  const f = order[0][0], r = S.risk.get(f.path), pl = r.places[0];
  openFile(f.path, pl?.line, true, pl && !pl.added);
  toast(r.summary);
}

// ---------- hand it on ----------
function copy(text, said) { be.call("copy_text", { text }).then(() => toast(said)).catch((e) => toast(String(e))); }
function copyRef() {
  const l = S.view?.lines[S.cur];
  if (!l) return;
  const ref = `${S.curPath}:${l.kind === "del" ? l.old : l.new}${l.kind === "del" ? " (removed)" : ""}`;
  copy(ref, `Copied ${ref}`);
}
function copyReview() {
  if (S.review?.kind === "pr") {
    const d = drafts();
    if (!d.length) return toast("No comments");
    copy("# Review\n\n" + d.map((x) => `- ${x.path}:${x.line}\n  ${x.body}`).join("\n"), "Review copied");
  } else { S.copyNext = true; be.send({ type: "submit", pane: "" }); }
}
async function onWritten(m) {
  if (!S.copyNext) return toast(m.ok ? `${m.count} comment${m.count === 1 ? "" : "s"} written` : m.why);
  S.copyNext = false;
  if (!m.ok) return toast(m.why);
  try { copy(await be.call("read_file", { worktree: S.review.cwd, path: m.path }), "Review copied"); } catch (e) { toast(String(e)); }
}
function openEditor() {
  const l = S.view?.lines[S.cur];
  if (S.review?.kind !== "worktree") return toast("Open a worktree to edit");
  if (!l) return;
  be.call("open_editor", { worktree: S.review.cwd, path: S.curPath, line: l.new || l.old || 1 }).catch((e) => toast(String(e)));
}

// ---------- tree ----------
function buildTree() {
  const changed = new Map(S.files.map((f) => [f.path, f]));
  const paths = S.treeMode === "changed" || S.review?.kind === "pr" ? [...changed.keys()] : [...new Set([...S.allFiles, ...changed.keys()])];
  const total = new Map(), touched = new Map();
  for (const p of paths) for (const d of ancestors(p)) {
    total.set(d, (total.get(d) || 0) + 1);
    const c = changed.get(p);
    if (c) { const t = touched.get(d) || { n: 0, added: 0 }; t.n++; t.added += c.status === "added"; touched.set(d, t); }
  }
  const root = { d: new Map(), f: [] };
  for (const p of paths.sort()) {
    const parts = p.split("/"); let n = root;
    for (const k of parts.slice(0, -1)) { if (!n.d.has(k)) n.d.set(k, { d: new Map(), f: [], name: k }); n = n.d.get(k); }
    n.f.push({ name: parts.at(-1), path: p });
  }
  const rows = [], byName = (a, b) => a.name.localeCompare(b.name);
  (function walk(n, depth, prefix) {
    for (const d of [...n.d.values()].sort(byName)) {
      let node = d, label = d.name, path = prefix ? `${prefix}/${d.name}` : d.name;
      while (!node.f.length && node.d.size === 1) { [node] = node.d.values(); label += "/" + node.name; path += "/" + node.name; }
      const open = S.open.has(path), t = touched.get(path);
      rows.push({ dir: true, path, label, depth, open, hot: !!t, fresh: !!t && t.added === t.n && t.n === total.get(path) });
      if (open) walk(node, depth + 1, path);
    }
    for (const f of n.f.sort(byName)) rows.push({ file: true, path: f.path, label: f.name, depth, c: changed.get(f.path) });
  })(root, 0, "");
  return rows;
}

function setSeg(el, name, val) {
  const bs = [...el.querySelectorAll("button")];
  el.style.setProperty("--i", Math.max(0, bs.findIndex((b) => b.dataset[name] === val)));
  bs.forEach((b) => b.classList.toggle("on", b.dataset[name] === val));
}

function renderTree() {
  const light = isLight(), pr = S.review?.kind === "pr";
  const n = { added: 0, deleted: 0, renamed: 0, edited: 0 };
  for (const f of S.files) n[{ added: "added", deleted: "deleted", renamed: "renamed" }[f.status] || "edited"]++;
  $("#treeseg").hidden = pr;
  setSeg($("#treeseg"), "tm", S.treeMode);
  const seen = S.files.filter(isViewed).length;
  $("#sum").innerHTML = S.files.length ? `<span style="color:var(--add)">+${n.added}</span><span style="color:var(--warn)">${n.renamed} moved</span><span style="color:var(--del)">−${n.deleted}</span><span style="color:var(--ink-muted)">${n.edited} edited</span><span style="color:var(--ink-muted)">${seen}/${S.files.length} viewed</span>` : "";
  if (S.loading && !S.files.length) { $("#rows").innerHTML = [70, 55, 80, 45, 65, 50, 75].map((w, i) => `<div class="skel" style="--w:${w}%;--i:${i}"></div>`).join(""); return; }
  S.trows = buildTree();
  let k = 0;
  $("#rows").innerHTML = S.trows.map((r, i) => {
    const cur = S.focus === "tree" && i === S.tcur ? " cur" : "";
    const pad = `padding-left:${6 + r.depth * 12}px`;
    const inn = S.treeIn && r.path.startsWith(S.treeIn + "/") ? ` in" style="--i:${Math.min(k++, 12)};${pad}` : `" style="${pad}`;
    if (r.dir) return `<div class="trow${cur}${inn}" data-tk="${esc(r.path)}" data-dir="1"><span class="ch${r.open ? " open" : ""}">▸</span><img alt="" src="${folderIcon(r.label.split("/").at(-1), r.open, light)}"><span class="nm ${r.fresh ? "A" : ""}">${esc(r.label)}</span>${r.hot && !r.fresh ? '<span class="dot"></span>' : ""}</div>`;
    const st = r.c ? LETTER[r.c.status] || "M" : "";
    const sel = r.path === S.curPath ? " sel" : "", seenIt = r.c && isViewed(r.c) ? " viewed" : "";
    const cc = commentCount(r.c), fr = S.fresh.files[r.path];
    return `<div class="trow${sel}${cur}${seenIt}${inn}" data-tk="${esc(r.path)}"><span class="ch"></span><img alt="" src="${fileIcon(r.label, light)}"><span class="nm ${st || "plain"}">${esc(r.label)}</span>${S.risk.has(r.path) ? '<span class="rk">⚠</span>' : ""}${fr ? `<span class="fr">${fr}</span>` : ""}${cc ? `<span class="cn">●${cc}</span>` : ""}${seenIt ? '<span class="vw">✓</span>' : ""}<span class="st ${st}">${st}</span></div>`;
  }).join("");
  if (S.focus === "tree") $("#rows").children[S.tcur]?.scrollIntoView({ block: "nearest" });
}

function toggleDir(path) {
  if (!S.open.has(path)) { S.open.add(path); S.treeIn = path; renderTree(); S.treeIn = null; return; }
  const kids = [...$("#rows").children].filter((el) => el.dataset.tk.startsWith(path + "/"));
  if (!kids.length || reduced()) { S.open.delete(path); return renderTree(); }
  kids.forEach((el) => el.classList.add("out"));
  setTimeout(() => { S.open.delete(path); renderTree(); }, 130);
}

// ---------- sidebar ----------
function checkGlyph(pr) {
  const c = pr.statusCheckRollup || [];
  if (c.some((x) => ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED"].includes(x.conclusion || x.state))) return ["✗", "var(--del)"];
  if (c.some((x) => (x.status && x.status !== "COMPLETED") || x.state === "PENDING")) return ["◐", "var(--warn)"];
  return c.length ? ["✓", "var(--add)"] : ["", ""];
}

function renderSidebar() {
  const byBranch = new Map(S.prs.map((p) => [p.headRefName, p]));
  $("#repoName").textContent = S.repo ? S.repo.split("/").at(-1) : "";
  $("#repoPath").textContent = home(S.repo);
  const key = S.review?.key;
  $("#wlist").innerHTML = S.worktrees.map((t, i) => {
    const pr = byBranch.get(t.branch);
    const cls = `lrow${t.path === key ? " on" : ""}${(S.focus === "worktrees" || S.wpend != null) && i === S.wcur ? " cur" : ""}${t.available ? "" : " gone"}`;
    return `<button class="${cls}" data-w="${i}" style="--i:${i}"><span class="mk">${t.path === key ? "▸" : ""}</span><span class="nm">${esc(t.branch || t.path.split("/").at(-1))}</span>${pr ? `<span class="pr">#${pr.number}</span>` : ""}<span class="mt">${!t.available ? "gone" : S.stale.has(t.path) ? S.stale.get(t.path).split(" ")[0] : t.ahead ? "+" + t.ahead : ""}</span>${t.dirty ? `<span class="mt" style="color:var(--warn)">~${t.dirty}</span>` : ""}</button>`;
  }).join("");
  $("#plist").innerHTML = S.prs.length ? S.prs.map((p, i) => {
    const [g, col] = checkGlyph(p);
    const on = key === "pr:" + p.number;
    const cls = `lrow${on ? " on" : ""}${S.focus === "prs" && i === S.pcur ? " cur" : ""}`;
    return `<button class="${cls}" data-p="${i}" style="--i:${i}"><span class="mk">${on ? "▸" : ""}</span><span class="mt">#${p.number}</span><span class="nm sans">${esc(p.title)}</span><span class="mt" style="color:${col}">${g}</span></button>`;
  }).join("") : `<div class="empty">${esc(S.prsErr || "None open")}</div>`;
  document.querySelectorAll("[data-sec]").forEach((b) => b.parentElement.classList.toggle("closed", !!S.ui.sections[b.dataset.sec]));
  if (S.scrollW || S.focus === "worktrees") { $("#wlist .cur, #wlist .on")?.scrollIntoView({ block: "nearest" }); S.scrollW = false; }
  if (S.enterLists) { const s = $("#sidebar"); s.classList.remove("enter"); void s.offsetWidth; s.classList.add("enter"); S.enterLists = false; setTimeout(() => s.classList.remove("enter"), 700); }
}

// ---------- title and file header ----------
function renderTitle() {
  const r = S.review, add = S.files.reduce((a, f) => a + f.added, 0), del = S.files.reduce((a, f) => a + f.removed, 0);
  const t = S.worktrees.find((w) => w.path === r?.key);
  const name = r?.kind === "pr" ? `<span class="m">#${r.pr.number}</span><span class="b sans">${esc(r.pr.title)}</span>` : `<span class="b">${esc(t?.branch || t?.path.split("/").at(-1) || "")}</span>`;
  $("#title").innerHTML = r ? `${name}<span class="m">${S.files.length} file${S.files.length === 1 ? "" : "s"} <span style="color:var(--add)">+${add}</span> <span style="color:var(--del)">−${del}</span></span>` : "";
  const scope = $("#scopeseg");
  scope.hidden = !(r?.kind === "worktree" && r.fork);
  if (!scope.hidden) setSeg(scope, "scope", r.scope);
  setSeg($("#viewseg"), "view", S.set.layout);
  $("#finish").hidden = r?.kind !== "pr";
  $("#btn-sb").classList.toggle("on", S.ui.sidebar);
  $("#btn-tr").classList.toggle("on", S.ui.tree);
}

function renderHead() {
  const v = S.view, f = S.files.find((x) => x.path === S.curPath);
  if (!S.curPath) { $("#fhead").innerHTML = ""; return; }
  $("#fhead").innerHTML = `<img alt="" src="${fileIcon(S.curPath.split("/").at(-1), isLight())}"><span class="p">${esc(S.curPath)}</span>${f ? `<span class="c"><span style="color:var(--add)">+${f.added}</span> <span style="color:var(--del)">−${f.removed}</span></span>` : v ? '<span class="c" style="color:var(--ink-muted)">unchanged</span>' : ""}`;
}

// ---------- diff ----------
const enc = new TextEncoder(), dec = new TextDecoder();
function hl(text, runs) {
  if (!runs?.length) return esc(text);
  // runs are byte offsets; JS strings are UTF-16.
  const ascii = !/[^\x00-\x7f]/.test(text), bytes = ascii ? null : enc.encode(text);
  const cut = (a, b) => (ascii ? text.slice(a, b) : dec.decode(bytes.subarray(a, b)));
  let out = "", pos = 0;
  for (const [s, l, k] of runs) {
    if (s > pos) out += esc(cut(pos, s));
    out += `<span class="k${k}">${esc(cut(s, s + l))}</span>`;
    pos = s + l;
  }
  return out + esc(cut(pos, bytes ? bytes.length : text.length));
}

function hunkHead(v, k) {
  const at = v.hunks[k].at, end = v.hunks[k + 1]?.at ?? v.lines.length, ls = v.lines.slice(at, end);
  const o = ls.filter((l) => l.kind !== "add"), n = ls.filter((l) => l.kind !== "del");
  return `@@ -${o[0]?.old ?? 0},${o.length} +${n[0]?.new ?? 0},${n.length} @@ ${v.hunks[k].section || ""}`;
}

const noteHtml = (n) => n.github
  ? `<div class="nwrap"><div class="note gh">${n.thread.map((c, i) => `<div class="who"><b>${esc(c.user)}</b><span>${esc((c.created_at || "").slice(0, 10))}${n.outdated && !i ? " · outdated" : ""}</span></div><p>${esc(c.body)}</p>`).join("")}</div></div>`
  : `<div class="nwrap"><div class="note"><div class="who"><i>●</i><b>you</b><span>${esc(n.state)} · ${n.line}${n.removed ? " removed" : ""}</span></div><p>${esc(n.body)}</p></div></div>`;
const composerHtml = () => `<div class="nwrap"><div class="note"><textarea id="compose" rows="3" placeholder="${S.composerReply ? "Reply" : "Comment"}" aria-label="Comment"></textarea></div></div>`;
const skeleton = () => `<div class="skels">${[60, 85, 40, 72, 55, 90, 35, 68, 50, 78].map((w, i) => `<div class="skel" style="--w:${w}%;--i:${i}"></div>`).join("")}</div>`;

function renderDiff() {
  const v = S.view, el = $("#drows");
  $("#diff").classList.toggle("split", S.set.layout === "split");
  if (!v) { el.innerHTML = ""; S.els = []; return; }
  const L = v.lines, hunkAt = new Map(v.hunks.map((h, k) => [h.at, k]));
  const where = new Map(L.map((l, i) => [(l.kind === "del" ? "d" : "n") + (l.kind === "del" ? l.old : l.new), i]));
  const notes = new Map();
  const all = viewNotes();
  for (const n of all) { const i = where.get((n.removed ? "d" : "n") + n.line); if (i != null) notes.set(i, [...(notes.get(i) || []), n]); }
  const top = all.filter((n) => !n.line).map(noteHtml).join("");
  const fr = S.fresh.path === v.path ? S.fresh.rows : null, new_ = (i) => (fr?.has(i) ? " fresh" : "");
  const after = (i) => (notes.get(i) || []).map(noteHtml).join("") + (S.composer === i ? composerHtml() : "");
  const hit = (i) => (S.q && L[i].text.toLowerCase().includes(S.q) ? " hit" : "");
  let h = top;
  if (S.set.layout === "unified") {
    L.forEach((l, i) => {
      if (hunkAt.has(i)) h += `<div class="hunk">${esc(hunkHead(v, hunkAt.get(i)))}</div>`;
      h += `<div class="row ${l.kind}${hit(i)}${new_(i)}" data-i="${i}"><span class="ln">${l.old || ""}</span><span class="ln">${l.new || ""}</span><span class="sg">${l.kind === "add" ? "+" : l.kind === "del" ? "−" : ""}</span><span class="tx">${hl(l.text, l.runs)}</span></div>${after(i)}`;
    });
  } else {
    const half = (i, side) => {
      if (i == null) return `<div class="half void"></div>`;
      const l = L[i], k = l.kind === "context" ? "" : l.kind;
      return `<div class="half ${k}${hit(i)}${new_(i)}" data-i="${i}"><span class="ln">${side === "L" ? l.old || "" : l.new || ""}</span><span class="sg">${k === "add" ? "+" : k === "del" ? "−" : ""}</span><span class="tx">${hl(l.text, l.runs)}</span></div>`;
    };
    for (let i = 0; i < L.length;) {
      if (hunkAt.has(i)) h += `<div class="hunk">${esc(hunkHead(v, hunkAt.get(i)))}</div>`;
      if (L[i].kind === "context") { h += `<div class="row">${half(i, "L")}${half(i, "R")}</div>${after(i)}`; i++; continue; }
      const dels = [], adds = [];
      while (i < L.length && L[i].kind === "del" && !(dels.length && hunkAt.has(i))) dels.push(i++);
      while (i < L.length && L[i].kind === "add" && !(adds.length && hunkAt.has(i))) adds.push(i++);
      for (let j = 0; j < Math.max(dels.length, adds.length); j++) h += `<div class="row">${half(dels[j], "L")}${half(adds[j], "R")}</div>${after(dels[j] ?? -1)}${after(adds[j] ?? -1)}`;
    }
  }
  el.innerHTML = h;
  S.els = [];
  el.querySelectorAll("[data-i]").forEach((e) => (S.els[+e.dataset.i] ||= []).push(e));
  if (S.enter) { el.classList.remove("enter"); void el.offsetWidth; el.classList.add("enter"); S.enter = false; }
  placeCursor(true);
  if (S.composer != null) {
    const t = $("#compose");
    if (t) { t.value = S.draft || ""; t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
  }
}

function renderMain() {
  const v = S.view, f = S.files.find((x) => x.path === S.curPath);
  renderHead();
  if (!S.curPath || (!v && !f)) {
    $("#drows").innerHTML = S.loading ? skeleton()
      : S.plainErr ? `<div class="blank"><p>${esc(S.plainErr)}</p></div>`
      : S.curPath ? "" : `<div class="blank">${bug(7)}<h1>No changes yet</h1></div>`;
    S.els = []; placeCursor(true); return;
  }
  if (!v) { $("#drows").innerHTML = skeleton(); S.els = []; placeCursor(true); return; }
  renderDiff();
}

// ---------- cursor ----------
function placeCursor(snap) {
  const c = $("#cursor"), e = S.els[S.cur]?.[0], row = e?.closest(".row") || e;
  const show = row && (S.focus === "diff" || S.focus === "insert");
  c.classList.toggle("off", !show);
  if (!row) return;
  if (snap) c.classList.add("snap");
  c.style.transform = `translateY(${row.offsetTop}px)`;
  c.style.height = row.offsetHeight + "px";
  if (snap) { void c.offsetWidth; c.classList.remove("snap"); }
}

let raf = 0;
function travel(to) {
  const d = $("#diff"); cancelAnimationFrame(raf);
  const from = d.scrollTop, dist = Math.abs(to - from);
  if (dist < 1) return;
  if (dist <= 60 || reduced()) { d.scrollTop = to; return; }
  const dur = Math.min(250, 60 + dist / 4), t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / dur); d.scrollTop = from + (to - from) * k; if (k < 1) raf = requestAnimationFrame(step); };
  raf = requestAnimationFrame(step);
}

function reveal(center) {
  const e = S.els[S.cur]?.[0]; if (!e) return;
  const d = $("#diff"), r = e.getBoundingClientRect(), dr = d.getBoundingClientRect(), pad = 4 * rowPx();
  if (center) return travel(d.scrollTop + r.top - dr.top - dr.height / 2 + 10);
  if (r.top < dr.top + pad) travel(d.scrollTop - (dr.top + pad - r.top));
  else if (r.bottom > dr.bottom - pad) travel(d.scrollTop + (r.bottom - dr.bottom + pad));
}

function moveTo(i, center) {
  if (!S.view?.lines.length) return;
  S.cur = Math.max(0, Math.min(S.view.lines.length - 1, i));
  placeCursor(); reveal(center); renderStatus();
}

function jumpHunk(dir) {
  const hs = S.view?.hunks; if (!hs?.length) return;
  let k = -1; hs.forEach((h, i) => { if (h.at <= S.cur) k = i; });
  moveTo(hs[(k + dir + hs.length) % hs.length].at);
}

// `{` and `}`: the blank line or hunk edge before and after, as the TUI's next_break.
function jumpBreak(dir) {
  const v = S.view; if (!v?.lines.length) return;
  const edges = new Set();
  v.lines.forEach((l, i) => { if (!l.text.trim()) edges.add(i); });
  v.hunks.forEach((h, k) => { edges.add(h.at); edges.add((v.hunks[k + 1]?.at ?? v.lines.length) - 1); });
  const all = [...edges].sort((a, b) => a - b);
  moveTo(dir > 0 ? all.find((i) => i > S.cur) ?? v.lines.length - 1 : [...all].reverse().find((i) => i < S.cur) ?? 0);
}

function jumpFile(dir) {
  if (!S.files.length) return;
  const i = S.files.findIndex((f) => f.path === S.curPath);
  openFile(S.files[(i + dir + S.files.length) % S.files.length].path, null, true);
}

function jumpComment(dir) {
  const v = S.view, notes = viewNotes();
  if (!v || !notes.length) return;
  const idx = notes.map((n) => v.lines.findIndex((l) => (n.removed ? l.kind === "del" && l.old === n.line : l.kind !== "del" && l.new === n.line))).filter((i) => i >= 0).sort((a, b) => a - b);
  const next = dir > 0 ? idx.find((i) => i > S.cur) ?? idx[0] : [...idx].reverse().find((i) => i < S.cur) ?? idx.at(-1);
  if (next != null) moveTo(next, true);
}

function commentHere(on) {
  if (on && (!S.view?.lines.length || S.view.status === "plain")) return toast("Not in the diff");
  if (!on) S.composerReply = null;
  S.composer = on ? S.cur : null; S.focus = on ? "insert" : "diff"; S.draft = "";
  renderDiff(); renderStatus();
  if (on) reveal(false);
}

async function sendComment(text) {
  const l = S.view.lines[S.composer];
  if (S.review.kind === "pr") {
    if (S.composerReply) {
      const root = S.composerReply, number = S.review.pr.number;
      commentHere(false);
      try { await be.call("reply_thread", { repo: S.repo, number, root, body: text }); toast("Reply posted"); await loadThreads(); } catch (e) { toast(String(e)); }
      return;
    }
    (S.saved.drafts[draftKey()] ||= []).push({ id: Date.now(), path: S.view.path, line: l.kind === "del" ? l.old : l.new, side: l.kind === "del" ? "LEFT" : "RIGHT", body: text });
    persist(); commentHere(false); renderTree(); renderStatus();
    return;
  }
  be.send({ type: "comment", path: S.view.path, new: l.new, old: l.old, text, pane: "" });
  commentHere(false);
}

function replyHere() {
  if (S.review?.kind !== "pr") return toast("Replies are for pull requests");
  const l = S.view?.lines[S.cur];
  if (!l) return;
  const del = l.kind === "del", n = prNotes(S.view.path).find((x) => x.github && x.removed === del && x.line === (del ? l.old : l.new));
  if (!n) return toast("No thread here");
  S.composerReply = n.root;
  commentHere(true);
}

function deleteCommentHere() {
  const l = S.view?.lines[S.cur];
  if (!l) return;
  const del = l.kind === "del", n = viewNotes().find((x) => x.removed === del && x.line === (del ? l.old : l.new));
  if (!n) return toast("No comment here");
  if (S.review.kind === "pr") {
    if (!n.did) return toast("That one is on GitHub");
    S.saved.drafts[draftKey()] = drafts().filter((d) => d.id !== n.did);
    persist(); renderDiff(); renderTree(); renderStatus();
    return;
  }
  be.send({ type: "uncomment", id: n.id });
}

function runSearch(q) {
  S.q = q.toLowerCase(); S.search = null; S.focus = "diff";
  renderDiff(); renderStatus();
  if (S.q) searchStep(1, true);
}
function searchStep(dir, inclusive) {
  const L = S.view?.lines; if (!L || !S.q) return;
  for (let k = inclusive ? 0 : 1; k <= L.length; k++) {
    const i = (S.cur + dir * k + L.length * 2) % L.length;
    if (L[i].text.toLowerCase().includes(S.q)) return moveTo(i, true);
  }
  toast("No match");
}

// ---------- status bar ----------
function renderStatus() {
  const l = S.view?.lines[S.cur], pending = pendingCount();
  const mode = S.composer != null ? ["INSERT", "ins"] : S.search ? ["SEARCH", "ins"] : S.focus === "diff" ? [S.view?.status === "plain" ? "VIEW" : "NORMAL", ""] : [S.focus.toUpperCase(), "foc"];
  const m = $("#mode");
  m.textContent = mode[0]; m.className = "mode " + mode[1];
  const t = S.worktrees.find((w) => w.path === S.review?.key);
  $("#sbranch").textContent = S.review?.kind === "pr" ? `#${S.review.pr.number}` : t?.branch || "";
  $("#spos").textContent = l ? `${S.curPath.split("/").at(-1)}:${l.new || l.old}` : "";
  $("#spend").textContent = pending ? `${pending} ${S.review?.kind === "pr" ? "draft" : "pending"}` : "";
  $("#spend").hidden = !pending;
  $("#sfresh").textContent = S.fresh.total ? `${S.fresh.total} fresh` : "";
  $("#sfresh").hidden = !S.fresh.total;
  $("#srisk").textContent = S.risk.size ? `⚠ ${S.risk.size}` : "";
  $("#srisk").hidden = !S.risk.size;
  $("#spchord").textContent = S.pending || "";
  const q = $("#sq");
  q.hidden = !S.search;
  if (S.search && document.activeElement !== q) { q.value = S.search.q; q.focus(); }
}

function renderAll() {
  $("#app").dataset.screen = S.screen;
  $("#body").classList.toggle("no-sb", !S.ui.sidebar);
  $("#body").classList.toggle("no-tr", !S.ui.tree);
  if (S.screen !== "review") return;
  renderTitle(); renderSidebar(); renderTree(); renderMain(); renderStatus();
}

// ---------- keys ----------
const move = (d) => () => moveTo(S.cur + d * Math.max(1, S.num || 1));
const page = (d) => () => moveTo(S.cur + d * Math.floor($("#diff").clientHeight / (2 * rowPx())));
function setFocus(f) {
  if (f === "tree" && !S.ui.tree) { S.ui.tree = true; persist(); }
  if ((f === "worktrees" || f === "prs") && !S.ui.sidebar) { S.ui.sidebar = true; persist(); }
  S.focus = f;
  if (f === "tree") S.tcur = Math.max(0, S.trows.findIndex((r) => r.path === S.curPath));
  renderAll();
}
const toDiff = () => setFocus("diff");
function togglePane(which) { S.ui[which] = !S.ui[which]; persist(); renderAll(); setTimeout(() => placeCursor(true), 260); }
const setLayout = (l) => { S.set.layout = l; persist(); renderTitle(); renderDiff(); };
const submitReview = () => (S.review?.kind === "pr" ? openFinish() : be.send({ type: "submit", pane: "" }));

const GLOBAL = {
  "]w": () => cycleWorktree(1), "[w": () => cycleWorktree(-1), "gt": () => cycleWorktree(1), "gT": () => cycleWorktree(-1), "␣fw": openWorktrees,
  "F2": () => setFocus("worktrees"), "␣lp": () => setFocus("prs"), "?": openHelp,
  "␣w": openWorktrees, "␣dw": () => openCleanup(), "␣y": copyRef, "␣Y": copyReview, "gf": openEditor,
  "␣e": () => setFocus("tree"), "␣o": toDiff, "␣b": () => togglePane("sidebar"),
  "␣ff": openFinder, "␣fg": openGrep, "␣pp": openProjects, "␣,": openSettings,
  "|": () => setLayout(S.set.layout === "split" ? "unified" : "split"),
  "F4": () => S.review?.fork && setScope(S.review.scope === "branch" ? "uncommitted" : "branch"),
  "Tab": () => document.body.classList.toggle("zen"),
  "␣F": () => { S.treeMode = S.treeMode === "all" ? "changed" : "all"; persist(); renderTree(); },
  "C-s": submitReview, "R": () => refreshAll(true),
  "/": () => { S.search = { q: "" }; S.pending = ""; renderStatus(); },
};
const DIFF = {
  "j": move(1), "k": move(-1), "ArrowDown": move(1), "ArrowUp": move(-1), "C-d": page(1), "C-u": page(-1),
  "gg": () => moveTo(0), "G": () => moveTo(1e9), "zz": () => moveTo(S.cur, true), "}": () => jumpBreak(1), "{": () => jumpBreak(-1),
  "]h": () => jumpHunk(1), "[h": () => jumpHunk(-1), "]f": () => jumpFile(1), "[f": () => jumpFile(-1),
  "]c": () => jumpComment(1), "[c": () => jumpComment(-1),
  "m": markNow, "M": dropMark, "]m": () => jumpFresh(1), "[m": () => jumpFresh(-1), "v": () => toggleViewed(S.curPath),
  "]u": () => jumpUnviewed(1), "[u": () => jumpUnviewed(-1), "]r": () => jumpRisk(1), "[r": () => jumpRisk(-1), "␣r": replyHere,
  "␣c": () => commentHere(true), "␣dc": deleteCommentHere, "n": () => searchStep(1), "N": () => searchStep(-1),
  "Escape": () => { if (S.q) { S.q = ""; renderDiff(); } },
};
function cleanOne(t) {
  if (!t) return;
  if (t.path === S.worktrees[0]?.path) return toast("That is the main worktree");
  if (t.path === S.review?.key) return toast("That one is on screen");
  openCleanup(t.path);
}

function listKeys() {
  const f = S.focus, key = f === "tree" ? "tcur" : f === "worktrees" ? "wcur" : "pcur";
  const len = () => (f === "tree" ? S.trows.length : f === "worktrees" ? S.worktrees.length : S.prs.length);
  const go = (i) => { S[key] = Math.max(0, Math.min(len() - 1, i)); f === "tree" ? renderTree() : renderSidebar(); };
  const act = () => {
    if (f === "worktrees") return S.worktrees[S.wcur] && (toDiff(), selectWorktree(S.worktrees[S.wcur].path));
    if (f === "prs") return S.prs[S.pcur] && (toDiff(), openPr(S.prs[S.pcur]));
    const r = S.trows[S.tcur]; if (!r) return;
    if (r.dir) return toggleDir(r.path);
    toDiff(); openFile(r.path);
  };
  const fold = (open) => {
    const r = S.trows[S.tcur]; if (f !== "tree" || !r) return;
    if (r.dir) { if (open !== S.open.has(r.path)) toggleDir(r.path); }
    else if (open) { toDiff(); openFile(r.path); }
    else { const p = S.trows.findIndex((x) => x.dir && r.path.startsWith(x.path + "/")); if (p >= 0) go(p); }
  };
  return { "j": () => go(S[key] + 1), "k": () => go(S[key] - 1), "ArrowDown": () => go(S[key] + 1), "ArrowUp": () => go(S[key] - 1), "gg": () => go(0), "G": () => go(1e9), "Enter": act, "l": () => fold(true), "h": () => fold(false), "zo": () => fold(true), "zc": () => fold(false), "o": act, "Escape": toDiff, "v": () => f === "tree" && toggleViewed(S.trows[S.tcur]?.path), "dd": () => f === "worktrees" && cleanOne(S.worktrees[S.wcur]) };
}

let timer;
function onKey(e) {
  if (e.target.matches("input, textarea, select") || S.overlay || S.screen !== "review" || e.metaKey || e.altKey) return;
  let t = e.key;
  if (t === " ") t = "␣";
  else if (e.ctrlKey) t = "C-" + t.toLowerCase();
  else if (["Shift", "Control", "Alt", "Meta"].includes(t)) return;
  if (!S.pending && /^[1-9]$/.test(t)) { S.num = (S.num || 0) * 10 + +t; return; }
  if (S.num && /^\d$/.test(t)) { S.num = S.num * 10 + +t; return; }
  const buf = (S.pending || "") + t, map = { ...GLOBAL, ...(S.focus === "diff" ? DIFF : listKeys()) };
  clearTimeout(timer);
  if (map[buf]) { e.preventDefault(); S.pending = ""; map[buf](); S.num = 0; renderStatus(); }
  else if (Object.keys(map).some((k) => k.startsWith(buf))) { e.preventDefault(); S.pending = buf; renderStatus(); timer = setTimeout(() => { S.pending = ""; S.num = 0; renderStatus(); }, 1500); }
  else { S.pending = ""; S.num = 0; renderStatus(); }
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && S.overlay) { closeOverlay(); e.preventDefault(); e.stopPropagation(); } }, true);
addEventListener("keydown", onKey);
addEventListener("focus", () => refreshAll(false));
addEventListener("input", (e) => { if (e.target.id === "compose") S.draft = e.target.value; });

addEventListener("keydown", (e) => {
  if (e.target.id === "compose") {
    if (e.key === "Escape") { commentHere(false); e.preventDefault(); }
    else if (e.key === "Enter" && !e.shiftKey) { const t = e.target.value.trim(); if (t) sendComment(t); else commentHere(false); e.preventDefault(); }
  } else if (e.target.id === "sq") {
    if (e.key === "Escape") { S.search = null; $("#sq").blur(); renderStatus(); e.preventDefault(); }
    else if (e.key === "Enter") { runSearch(e.target.value); $("#sq").blur(); e.preventDefault(); }
  }
});

// ---------- mouse ----------
addEventListener("click", (e) => {
  const t = e.target.closest("[data-view],[data-tm],[data-scope],[data-w],[data-p],[data-tk],[data-close],[data-sec],#btn-sb,#btn-tr,#btn-rf,#finish,#repo,#shelp");
  if (!t) return;
  const d = t.dataset;
  if (d.view) setLayout(d.view);
  else if (d.scope) setScope(d.scope);
  else if (d.tm) { S.treeMode = d.tm; persist(); renderTree(); }
  else if (d.w) selectWorktree(S.worktrees[+d.w].path);
  else if (d.p) openPr(S.prs[+d.p]);
  else if (d.sec) { S.ui.sections[d.sec] = !S.ui.sections[d.sec]; persist(); renderSidebar(); }
  else if (d.tk) {
    const r = S.trows.find((x) => x.path === d.tk);
    if (r?.dir) toggleDir(r.path); else { openFile(d.tk); toDiff(); }
  }
  else if (t.id === "btn-sb") togglePane("sidebar");
  else if (t.id === "btn-tr") togglePane("tree");
  else if (t.id === "btn-rf") refreshAll(true);
  else if (t.id === "finish") openFinish();
  else if (t.id === "repo") openProjects();
  else if (t.id === "shelp") openHelp();
  else if ("close" in d && (e.target === t || t.tagName === "BUTTON")) closeOverlay();
});

Object.assign(api, { renderAll, openPath, showReview, openPr, refreshWorktrees, selectWorktree: (p) => selectWorktree(p),
  prRemarks: () => drafts().map((d) => ({ path: d.path, line: d.line, side: d.side, body: d.body })),
  afterFinish: () => { delete S.saved.drafts[draftKey()]; persist(); loadThreads(); renderAll(); }, openFile: (p, l) => openFile(p, l, true) });

// ---------- start ----------
(async function init() {
  await loadIcons();
  be.onWire(onWire);
  const st = await be.call("startup");
  const old = st.state || {};
  Object.assign(S.saved, { recent: old.recent || [], last: old.last || {}, scope: old.scope || {}, viewed: old.viewed || {}, drafts: old.drafts || {} });
  S.set = { ...DEFAULTS, ...(old.theme ? { theme: old.theme } : {}), ...(old.layout ? { layout: old.layout } : {}), ...(old.set || {}) };
  if (old.ui) Object.assign(S.ui, old.ui);
  S.treeMode = old.treeMode || "changed";
  applySettings();
  if (st.arg) await openPath(st.arg);
  if (S.screen !== "review") showStart(); else renderAll();
})();
