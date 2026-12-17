// Everything that opens over the review: the folder picker, the telescope-style
// finders, settings, keys, and finishing a pull request.
import * as be from "./backend.js";
import { S, $, esc, api, toast, showOverlay, closeOverlay, fuzzy, marked, home, persist, applySettings, isLight } from "./state.js";
import { fileIcon, folderIcon } from "./icons.js";
import { bug } from "./mascot.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const moveKey = (e) => (e.key === "ArrowDown" || (e.ctrlKey && /^[jn]$/.test(e.key)) ? 1 : e.key === "ArrowUp" || (e.ctrlKey && /^[kp]$/.test(e.key)) ? -1 : 0);

export const segHtml = (name, opts, cur) =>
  `<div class="seg" style="--n:${opts.length};--i:${Math.max(0, opts.findIndex(([v]) => v === cur))}">${opts.map(([v, l]) => `<button type="button" data-${name}="${v}" class="${v === cur ? "on" : ""}">${l}</button>`).join("")}</div>`;

// ---------- folder picker: the start screen and <space>pp ----------
export function mountPicker(root, { onPick, onEscape }) {
  root.innerHTML = `<div class="pbox"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg><input id="pq" autocomplete="off" spellcheck="false" placeholder="Project or path" aria-label="Project or path"></div><div class="plist" id="pl"></div>`;
  const input = $("#pq", root), list = $("#pl", root);
  let all = [], items = [], sel = 0, token = 0;
  const light = isLight();

  const draw = () => {
    let last = "";
    list.innerHTML = items.length
      ? items.map((it, i) => {
          const head = it.group && it.group !== last ? `<div class="sec-h" style="--i:${i}">${(last = it.group)}</div>` : "";
          return `${head}<button type="button" class="lrow${i === sel ? " cur" : ""}" data-n="${i}" style="--i:${i}"><img alt="" src="${folderIcon(it.name.split("/").at(-1), false, light)}"><span class="nm">${it.pos ? marked(it.name, it.pos) : esc(it.name)}</span><span class="mt">${it.dir ? (it.repo ? "git" : "") : esc(home(it.path))}</span></button>`;
        }).join("")
      : `<div class="empty">No match</div>`;
    list.querySelector(".cur")?.scrollIntoView({ block: "nearest" });
  };

  const refresh = async () => {
    const t = ++token, q = input.value.trim();
    let next;
    if (/^[~/]/.test(q)) next = (await be.call("list_dirs", { prefix: q })).map((d) => ({ path: d.path, name: home(d.path), repo: d.repo, dir: true }));
    else if (!q) next = all;
    else next = all.map((p) => ({ p, f: fuzzy(q, p.name + " " + home(p.path)) })).filter((x) => x.f).sort((a, b) => b.f.score - a.f.score).map((x) => ({ ...x.p, pos: x.f.pos.filter((i) => i < x.p.name.length) }));
    if (t !== token) return;
    items = next.slice(0, 80); sel = 0; draw();
  };

  const pick = (it) => {
    if (!it) { const q = input.value.trim(); return /^[~/]/.test(q) && onPick(q.replace(/^~/, S.homeDir || "~")); }
    if (it.dir && !it.repo) { input.value = it.path + "/"; return refresh(); }
    onPick(it.path);
  };

  input.addEventListener("input", refresh);
  input.addEventListener("keydown", (e) => {
    const d = moveKey(e);
    if (d) { sel = (sel + d + items.length) % Math.max(1, items.length); draw(); e.preventDefault(); }
    else if (e.key === "Enter") { pick(items[sel]); e.preventDefault(); }
    else if (e.key === "Tab" && items[sel]?.dir) { input.value = items[sel].path + "/"; refresh(); e.preventDefault(); }
    else if (e.key === "Escape") { onEscape?.(); e.preventDefault(); }
  });
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-n]"); if (b) pick(items[+b.dataset.n]); });

  (async () => {
    const ps = await be.call("list_projects").catch(() => []);
    const rec = S.saved.recent.map((p) => ({ path: p, name: p.split("/").at(-1), group: "Recent" }));
    const seen = new Set(rec.map((r) => r.path));
    all = [...rec, ...ps.filter((p) => !seen.has(p.path)).map((p) => ({ ...p, group: "Projects" }))];
    items = all; draw();
  })();
  input.focus();
}

export function renderStart() {
  $("#start").innerHTML = `<div class="start-in">${bug(9)}<h1>Pick a repo</h1><div id="pick"></div></div>`;
  mountPicker($("#pick"), { onPick: (p) => api.openPath(p), onEscape: () => S.repo && api.showReview() });
}

// ---------- the palette: one box, a prefix picks what it searches ----------
// f' files (the default), t' text, w' worktrees, p' pull requests, r' repos.
const MODES = { f: "Files", t: "Grep", w: "Worktrees", p: "Pull requests", r: "Projects" };
const parse = (v) => { const m = /^([ftwpr])'/.exec(v); return m ? [m[1], v.slice(2)] : ["f", v]; };

const codeHtml = (text, focus) => {
  const all = text.split("\n"), from = focus ? Math.max(0, focus - 1 - 60) : 0;
  return `<div class="pl">${all.slice(from, from + 260).map((l, i) => `<div class="${from + i + 1 === focus ? "fl" : ""}"><span class="ln">${from + i + 1}</span><span class="tx">${esc(l) || " "}</span></div>`).join("")}</div>`;
};
const previewOf = async (path, focus) => {
  if (S.review?.kind === "pr") return `<div class="empty">Open the file to read its diff.</div>`;
  const text = await be.call("read_file", { worktree: S.review.cwd, path }).catch((e) => `// ${e}`);
  return `<div class="ph"><img alt="" src="${fileIcon(path.split("/").at(-1), isLight())}"><span>${esc(path)}</span></div>${codeHtml(text, focus)}`;
};
const facts = (rows) => `<div class="pl">${rows.map(([k, v]) => `<div><span class="ln" style="width:72px">${k}</span><span class="tx">${esc(v)}</span></div>`).join("")}</div>`;

let projectsCache = null;

export function openPalette(initial = "") {
  showOverlay(`<div class="scrim" data-close><div class="tele" role="dialog" aria-label="Find">
    <div class="tcol"><div class="tbox tprompt"><span class="tl" id="tt">Files</span><span class="pi">›</span><input id="tq" autocomplete="off" spellcheck="false" aria-label="Find"><span class="cnt" id="tc"></span></div>
    <div class="tbox tresults"><span class="tl">Results</span><div class="tlist" id="tlist"></div></div></div>
    <div class="tbox tpreview"><span class="tl">Preview</span><div class="tprev" id="tprev"></div></div></div></div>`);
  const input = $("#tq"), list = $("#tlist"), prev = $("#tprev"), title = $("#tt");
  let items = [], sel = 0, token = 0, ptoken = 0, mode = "f";
  const light = isLight();

  const search = async (m, q) => {
    q = q.trim();
    if (m === "r") {
      projectsCache ||= await be.call("list_projects").catch(() => []);
      const rec = S.saved.recent.map((p) => ({ path: p, name: p.split("/").at(-1) }));
      const seen = new Set(rec.map((r) => r.path));
      return [...rec, ...projectsCache.filter((p) => !seen.has(p.path))]
        .map((p) => ({ p, f: fuzzy(q, p.name + " " + home(p.path)) })).filter((x) => x.f).sort((a, b) => b.f.score - a.f.score).slice(0, 200)
        .map(({ p, f }) => ({ path: p.path, html: `<img alt="" src="${folderIcon(p.name, false, light)}"><span class="rn">${marked(p.name, f.pos.filter((i) => i < p.name.length))}</span><span class="gp"><i>${esc(home(p.path))}</i></span>` }));
    }
    if (!S.review) return [];
    if (m === "w") {
      const pr = new Map(S.prs.map((p) => [p.headRefName, p]));
      return S.worktrees.map((t) => ({ t, f: fuzzy(q, (t.branch || t.path) + " " + t.path.split("/").at(-1)) })).filter((x) => x.f && x.t.available).sort((a, b) => b.f.score - a.f.score)
        .map(({ t, f }) => {
          const name = t.branch || t.path.split("/").at(-1), p = pr.get(t.branch), st = S.stale.get(t.path);
          return { t, path: t.path, html: `<span class="mk">${t.path === S.review.key ? "▸" : ""}</span><span class="rn">${marked(name, f.pos.filter((i) => i < name.length))}</span>${p ? `<span class="gp"><i>#${p.number}</i></span>` : ""}<span class="gp"><i>${st ? esc(st) : (t.ahead ? "+" + t.ahead : "") + (t.dirty ? " ~" + t.dirty : "")}</i></span>` };
        });
    }
    if (m === "p") {
      return S.prs.map((p) => ({ p, f: fuzzy(q, `#${p.number} ${p.title}`) })).filter((x) => x.f).sort((a, b) => b.f.score - a.f.score)
        .map(({ p, f }) => ({ p, html: `<span class="gp"><i>#${p.number}</i></span><span class="rn sans">${marked(p.title, f.pos.map((i) => i - `#${p.number} `.length).filter((i) => i >= 0))}</span>` }));
    }
    if (m === "t") {
      if (S.review.kind === "pr") return [];
      if (!q) return [];
      const hits = await be.call("grep", { worktree: S.review.cwd, query: q });
      const smart = q !== q.toLowerCase();
      return hits.map((h) => {
        const at = (smart ? h.text : h.text.toLowerCase()).indexOf(smart ? q : q.toLowerCase());
        const text = at >= 0 ? `${esc(h.text.slice(0, at))}<b>${esc(h.text.slice(at, at + q.length))}</b>${esc(h.text.slice(at + q.length))}` : esc(h.text);
        return { ...h, html: `<span class="gp">${esc(h.path.split("/").at(-1))}<i>:${h.line}</i></span><span class="gt">${text}</span>` };
      });
    }
    const changed = new Set(S.files.map((f) => f.path));
    const paths = [...new Set([...(S.review.kind === "pr" ? [] : S.allFiles), ...changed])];
    const ranked = q
      ? paths.map((p) => ({ p, f: fuzzy(q, p) })).filter((x) => x.f).sort((a, b) => b.f.score - a.f.score).slice(0, 200)
      : paths.slice().sort((a, b) => (changed.has(b) - changed.has(a)) || a.localeCompare(b)).slice(0, 200).map((p) => ({ p, f: { pos: [] } }));
    return ranked.map(({ p, f }) => {
      const i = p.lastIndexOf("/") + 1;
      return { path: p, html: `<img alt="" src="${fileIcon(p.slice(i), light)}"><span class="rn"><span class="dim">${marked(p.slice(0, i), f.pos)}</span>${marked(p.slice(i), f.pos, i)}</span>${changed.has(p) ? '<span class="chg"></span>' : ""}` };
    });
  };

  const preview = async (m, it) => {
    if (m === "f" || m === "t") return previewOf(it.path, it.line);
    if (m === "w") return `<div class="ph"><span>${esc(home(it.t.path))}</span></div>${facts([["branch", it.t.branch || "detached"], ["head", it.t.head], ["ahead", String(it.t.ahead ?? "-")], ["dirty", String(it.t.dirty ?? "-")], ["state", S.stale.get(it.t.path) || ""]])}`;
    if (m === "p") return `<div class="ph"><span>#${it.p.number}</span></div>${facts([["title", it.p.title], ["branch", it.p.headRefName], ["author", it.p.author?.login || ""], ["review", it.p.reviewDecision || "none"]])}`;
    return `<div class="ph"><span>${esc(home(it.path))}</span></div>`;
  };
  const pick = (m, it) => {
    if (m === "f") api.openFile(it.path);
    else if (m === "t") api.openFile(it.path, it.line);
    else if (m === "w") api.selectWorktree(it.path);
    else if (m === "p") api.openPr(it.p);
    else api.openPath(it.path);
  };

  const showPreview = async () => {
    const t = ++ptoken, it = items[sel], m = mode;
    if (!it) { prev.innerHTML = ""; return; }
    await sleep(50);
    if (t !== ptoken) return;
    const html = await preview(m, it).catch(() => "");
    if (t !== ptoken) return;
    prev.innerHTML = html;
    prev.querySelector(".fl")?.scrollIntoView({ block: "center" });
  };
  const draw = () => {
    list.innerHTML = items.slice(0, 200).map((it, i) => `<div class="tr${i === sel ? " sel" : ""}" data-n="${i}">${it.html}</div>`).join("");
    $("#tc").textContent = items.length ? `${sel + 1}/${items.length}` : "";
    list.querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  };
  const run = async () => {
    const [m, q] = parse(input.value), t = ++token;
    mode = m; title.textContent = MODES[m];
    if (m === "t") { await sleep(140); if (t !== token) return; }
    const r = await search(m, q).catch(() => []);
    if (t !== token) return;
    items = r; sel = 0; draw(); showPreview();
  };
  const go = (it) => { if (it) { closeOverlay(); pick(mode, it); } };

  input.addEventListener("input", run);
  input.addEventListener("keydown", (e) => {
    const d = moveKey(e);
    if (d && items.length) { sel = Math.max(0, Math.min(items.length - 1, sel + d)); draw(); showPreview(); e.preventDefault(); }
    else if (e.key === "Enter") { go(items[sel]); e.preventDefault(); }
  });
  list.addEventListener("click", (e) => { const r = e.target.closest("[data-n]"); if (r) go(items[+r.dataset.n]); });
  input.value = initial;
  run(); input.focus();
}

export const openFinder = () => openPalette("");
export const openGrep = () => openPalette("t'");
export const openWorktrees = () => openPalette("w'");
export const openProjects = () => openPalette("r'");

// ---------- cleaning up worktrees: a pull request that is over, a branch that has not moved ----------
export async function openCleanup(only) {
  showOverlay(`<div class="scrim" data-close><div class="pop clean" role="dialog" aria-label="Clean up worktrees"><div class="set-h">Clean up</div><div id="cl"><div class="skels"><div class="skel" style="--w:60%"></div><div class="skel" style="--w:80%;--i:1"></div></div></div></div></div>`);
  let list, dirty = 0;
  if (only) {
    const t = S.worktrees.find((w) => w.path === only);
    list = t ? [{ path: t.path, branch: t.branch, reason: "" }] : [];
  } else {
    try { const r = await be.call("stale_worktrees", { repo: S.repo }); list = r.stale; dirty = r.dirty; }
    catch (e) { closeOverlay(); return toast(String(e)); }
    list = list.filter((t) => t.path !== S.review?.key);
  }
  if (!S.overlay) return;
  const root = $("#cl");
  if (!list.length) { root.innerHTML = `<div class="empty" style="padding:8px 20px 20px">Nothing to clean${dirty ? ` (${dirty} with changes kept)` : ""}</div>`; return; }
  root.innerHTML = `<div class="clist">${list.map((t, i) => `<label class="crow"><input type="checkbox" checked data-i="${i}"><span class="nm">${esc(t.branch || t.path)}</span><span class="mt">${esc(t.reason)}</span><span class="cp">${esc(home(t.path))}</span></label>`).join("")}</div>
    ${dirty ? `<div class="empty" style="padding:0 20px">${dirty} with changes kept</div>` : ""}
    <div class="fa"><button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn pri" id="cgo">Remove ${list.length}</button></div>`;
  const go = $("#cgo");
  const count = () => { const n = root.querySelectorAll("input:checked").length; go.textContent = `Remove ${n}`; go.disabled = !n; };
  root.addEventListener("change", count);
  go.addEventListener("click", async () => {
    const chosen = [...root.querySelectorAll("input:checked")].map((c) => list[+c.dataset.i]);
    go.disabled = true; go.textContent = "Removing";
    let n = 0; const fail = [];
    for (const t of chosen) {
      try { await be.call("remove_worktree", { repo: S.repo, path: t.path }); n++; } catch (e) { fail.push(`${t.branch}: ${e}`); }
    }
    closeOverlay();
    toast(fail.length ? `Removed ${n}. ${fail[0]}` : `Removed ${n}`);
    api.refreshWorktrees();
  });
}

// ---------- settings ----------
export async function openSettings() {
  const fonts = await be.call("list_fonts").catch(() => []);
  const draw = () => {
    const s = S.set, fam = [...new Set(["JetBrains Mono", ...fonts, s.codeFont])];
    return `<div class="set-h">Settings</div>
      <div class="set-r"><span>Theme</span>${segHtml("theme", [["system", "System"], ["dark", "Dark"], ["light", "Light"]], s.theme)}</div>
      <div class="set-r"><span>Diff</span>${segHtml("layout", [["unified", "Unified"], ["split", "Split"]], s.layout)}</div>
      <div class="set-r"><span>File icons</span>${segHtml("icons", [["brand", "Brand"], ["off", "Off"]], s.icons)}</div>
      <div class="set-r"><span>Motion</span>${segHtml("motion", [["full", "Full"], ["reduced", "Reduced"]], s.motion)}</div>
      <div class="set-r"><span>Code font</span><select id="codeFont" aria-label="Code font">${fam.map((f) => `<option${f === s.codeFont ? " selected" : ""}>${esc(f)}</option>`).join("")}</select></div>
      <div class="set-r"><span>Code size</span><div class="step"><button type="button" data-size="-1" aria-label="Smaller">−</button><b>${s.codeSize}</b><button type="button" data-size="1" aria-label="Larger">+</button></div></div>
      <div class="set-r"><span>Interface font</span>${segHtml("uiFont", [["Inter", "Inter"], ["system-ui", "System"]], s.uiFont)}</div>`;
  };
  showOverlay(`<div class="scrim" data-close><div class="pop set" role="dialog" aria-label="Settings"><div id="setbody">${draw()}</div></div></div>`);
  const root = $("#setbody");
  const apply = (k, v) => { S.set[k] = v; applySettings(); persist(); api.renderAll(); };
  root.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-theme],[data-layout],[data-icons],[data-motion],[data-uiFont],[data-size]");
    if (!b) return;
    const seg = b.closest(".seg");
    if (b.dataset.size) { apply("codeSize", Math.max(11, Math.min(20, S.set.codeSize + +b.dataset.size))); root.innerHTML = draw(); return; }
    const key = Object.keys(b.dataset)[0];
    seg.style.setProperty("--i", [...seg.children].indexOf(b));
    seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    apply(key, b.dataset[key]);
  });
  root.addEventListener("change", (e) => { if (e.target.id === "codeFont") apply("codeFont", e.target.value); });
}

// ---------- keys ----------
const HELP = [
  ["Move", [["j k", "line"], ["⌃d ⌃u", "half page"], ["gg G", "first, last"], ["{ }", "paragraph"], ["zz", "centre"], ["/ n N", "search"]]],
  ["Jump", [["]h [h", "hunk"], ["]f [f", "file"], ["]c [c", "comment"], ["]w [w", "worktree"], ["]m [m", "fresh"], ["]u [u", "unviewed"], ["]r [r", "weak test"]]],
  ["Find", [["␣ff", "find"], ["f'", "files"], ["t'", "text"], ["w'", "worktrees"], ["p'", "pull requests"], ["r'", "repos"]]],
  ["Panes", [["␣e", "file tree"], ["␣o", "code"], ["␣b", "sidebar"], ["F2", "worktrees"], ["F4", "scope"]]],
  ["Review", [["␣c", "comment"], ["␣dc", "delete comment"], ["m M", "mark, drop"], ["v", "viewed"], ["␣r", "reply"], ["⌃s", "write or finish"]]],
  ["Share", [["␣y", "copy reference"], ["␣Y", "copy review"], ["gf", "open in editor"], ["␣dw", "clean worktrees"]]],
  ["View", [["R", "refresh"], ["|", "split"], ["tab", "zen"], ["␣,", "settings"], ["?", "keys"]]],
];
export function openHelp() {
  showOverlay(`<div class="scrim" data-close><div class="pop" role="dialog" aria-label="Keys"><div class="help">${HELP.map(([h, rows]) => `<div><h3>${h}</h3>${rows.map(([k, d]) => `<div><span>${d}</span><kbd>${k}</kbd></div>`).join("")}</div>`).join("")}</div></div></div>`);
}

// ---------- finish a pull request ----------
export function openFinish() {
  const pr = S.review?.pr;
  if (!pr) return;
  showOverlay(`<div class="scrim" data-close><form class="pop fin" id="fin" aria-label="Finish review">
    <div class="set-h">Finish review <span class="mt">#${pr.number}${api.prRemarks().length ? ` · ${api.prRemarks().length} inline` : ""}</span></div>
    <div class="verd">${[["COMMENT", "Comment"], ["APPROVE", "Approve"], ["REQUEST_CHANGES", "Request changes"]].map(([v, l], i) => `<label><input type="radio" name="v" value="${v}"${i === 1 ? " checked" : ""}><span>${l}</span></label>`).join("")}</div>
    <textarea id="fbody" rows="4" aria-label="Summary" placeholder="Summary"></textarea>
    <div class="fa"><button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn pri" id="fgo">Submit</button></div></form></div>`);
  $("#fbody").focus();
  const form = $("#fin");
  form.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) form.requestSubmit(); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const event = form.v.value, body = $("#fbody").value.trim();
    if (event === "REQUEST_CHANGES" && !body) return toast("Say what to change");
    const go = $("#fgo"); go.disabled = true; go.textContent = "Posting";
    try {
      await be.call("finish_pr", { repo: S.repo, number: pr.number, headOid: pr.headRefOid, event, body, remarks: api.prRemarks() });
      closeOverlay(); toast("Review posted"); api.afterFinish();
    } catch (err) { go.disabled = false; go.textContent = "Submit"; toast(String(err)); }
  });
}
