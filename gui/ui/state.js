// Shared state and the few helpers every module needs. No rendering lives here.
import * as be from "./backend.js";

export const $ = (s, r = document) => r.querySelector(s);
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export const DEFAULTS = { theme: "system", uiFont: "Inter", codeFont: "JetBrains Mono", codeSize: 13, layout: "unified", icons: "brand", motion: "full" };

export const S = {
  screen: "start", // "start" | "review"
  repo: null, worktrees: [], base: null, prs: [], prsErr: "", loading: false,
  review: null, // {kind: "worktree"|"pr", key, cwd, base, target, fork, scope, pr}
  files: [], allFiles: [], view: null, curPath: null, cur: 0, want: null,
  treeMode: "changed", open: new Set(), trows: [],
  focus: "diff", wcur: 0, tcur: 0, pcur: 0,
  composer: null, draft: "", search: null, q: "", overlay: null,
  ui: { sidebar: true, tree: true, sections: {} },
  set: { ...DEFAULTS },
  saved: { recent: [], last: {}, scope: {}, viewed: {}, drafts: {} },
  stale: new Map(), // worktree path -> "merged #12"
  fresh: { total: 0, files: {}, path: "", rows: new Set() }, // changed since the mark
  risk: new Map(), // path -> {summary, places}
  threads: [], composerReply: null,
  cursors: new Map(), raw: new Map(), els: [],
};

/** Functions the modules call on each other; filled in by app.js. */
export const api = {};

export const persist = () =>
  be.call("save_state", { state: { ...S.saved, set: S.set, ui: { sidebar: S.ui.sidebar, tree: S.ui.tree, sections: S.ui.sections }, treeMode: S.treeMode } });

const dark = matchMedia("(prefers-color-scheme: dark)");
export const isLight = () => document.documentElement.dataset.theme === "light";

export function applySettings() {
  const r = document.documentElement, s = S.set;
  r.dataset.theme = s.theme === "system" ? (dark.matches ? "dark" : "light") : s.theme;
  r.dataset.motion = s.motion;
  r.dataset.icons = s.icons;
  const size = Math.max(11, Math.min(20, +s.codeSize || 13));
  r.style.setProperty("--code", size + "px");
  r.style.setProperty("--row", Math.round(size * 1.54) + "px");
  r.style.setProperty("--mono", `"${s.codeFont}", "JetBrains Mono", "SF Mono", ui-monospace, Menlo, monospace`);
  r.style.setProperty("--sans", `"${s.uiFont}", Inter, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`);
}
dark.addEventListener("change", () => { if (S.set.theme === "system") { applySettings(); api.renderAll?.(); } });

export function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  $("#toast").append(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 180); }, 3200);
}

// Overlays: one at a time, arriving and leaving with the same curve.
let closing = 0;
export function showOverlay(html, onClose) {
  clearTimeout(closing);
  S.overlay = { onClose };
  const o = $("#overlay");
  o.classList.remove("closing");
  o.innerHTML = html;
}
export function closeOverlay() {
  if (!S.overlay) return;
  const cb = S.overlay.onClose;
  S.overlay = null;
  const o = $("#overlay");
  o.classList.add("closing");
  closing = setTimeout(() => { o.innerHTML = ""; o.classList.remove("closing"); }, 150);
  cb?.();
}

// A small fzf: every character of the query in order, words and the basename favoured.
export function fuzzy(q, s) {
  if (!q) return { score: 0, pos: [] };
  const smart = q !== q.toLowerCase(), hay = smart ? s : s.toLowerCase(), needle = smart ? q : q.toLowerCase();
  const whole = hay.lastIndexOf(needle);
  if (whole >= 0) return { score: 200 - whole + (whole === 0 || /[\/._\- ]/.test(hay[whole - 1]) ? 40 : 0) - s.length / 10, pos: [...Array(needle.length)].map((_, i) => whole + i) };
  const pos = []; let from = 0, score = 0, prev = -2;
  for (const c of needle) {
    const j = hay.indexOf(c, from);
    if (j < 0) return null;
    score += j === prev + 1 ? 12 : 4;
    if (j === 0 || /[\/._\- ]/.test(hay[j - 1])) score += 10;
    score -= Math.min(6, j - from);
    pos.push(j); prev = j; from = j + 1;
  }
  const base = s.lastIndexOf("/");
  if (pos[0] > base) score += 15;
  return { score: score - s.length / 20, pos };
}

/** `text` with the matched positions wrapped, for result rows. */
export function marked(text, pos, offset = 0) {
  const at = new Set(pos.map((p) => p - offset));
  let out = "", open = false;
  [...text].forEach((c, i) => {
    const on = at.has(i);
    if (on !== open) { out += on ? "<b>" : "</b>"; open = on; }
    out += esc(c);
  });
  return out + (open ? "</b>" : "");
}

export const home = (p) => (p || "").replace(/^\/home\/[^/]+/, "~");
