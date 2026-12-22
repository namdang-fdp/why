import { get, update } from "@/app/store";
import { viewNotes, openFile } from "./files";
export const $ = (selector: string) =>
  document.querySelector<HTMLElement>(selector)!;
const reduced = () =>
  document.documentElement.dataset.motion === "reduced" ||
  matchMedia("(prefers-reduced-motion: reduce)").matches;
export const rowPx = () =>
  parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--row"),
  ) || 20;
/** Marks the selected lines. React does not own data-vis, so moving the cursor re-renders no row. */
function placeSelection() {
  const { visual, cur } = get();
  document
    .querySelectorAll("#drows [data-vis]")
    .forEach((e) => e.removeAttribute("data-vis"));
  if (visual == null) return;
  const lo = Math.min(visual, cur),
    hi = Math.max(visual, cur);
  document.querySelectorAll<HTMLElement>("#drows [data-i]").forEach((e) => {
    const i = Number(e.dataset.i);
    if (i >= lo && i <= hi) e.setAttribute("data-vis", "");
  });
}
export function placeCursor(snap = false) {
  placeSelection();
  const c = $("#cursor"),
    e = document.querySelector<HTMLElement>(`#drows [data-i="${get().cur}"]`),
    row = e?.closest<HTMLElement>(".row") || e;
  const show = row && (get().focus === "diff" || get().focus === "insert");
  c.classList.toggle("off", !show);
  if (!row) return;
  if (snap) c.classList.add("snap");
  c.style.transform = `translateY(${row.offsetTop}px)`;
  c.style.height = row.offsetHeight + "px";
  if (snap) {
    void c.offsetWidth;
    c.classList.remove("snap");
  }
}

let raf = 0;
function travel(to: number) {
  const d = $("#diff");
  cancelAnimationFrame(raf);
  const from = d.scrollTop,
    dist = Math.abs(to - from);
  if (dist < 1) return;
  if (dist <= 60 || reduced()) {
    d.scrollTop = to;
    return;
  }
  const dur = Math.min(250, 60 + dist / 4),
    t0 = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / dur);
    d.scrollTop = from + (to - from) * k;
    if (k < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}

export function reveal(center = false) {
  requestAnimationFrame(() => scrollToRow(center));
}
function scrollToRow(center: boolean) {
  const e = document.querySelector<HTMLElement>(
    `#drows [data-i="${get().cur}"]`,
  );
  if (!e) return;
  const d = $("#diff"),
    r = e.getBoundingClientRect(),
    dr = d.getBoundingClientRect(),
    pad = 4 * rowPx();
  if (center) return travel(d.scrollTop + r.top - dr.top - dr.height / 2 + 10);
  if (r.top < dr.top + pad) travel(d.scrollTop - (dr.top + pad - r.top));
  else if (r.bottom > dr.bottom - pad)
    travel(d.scrollTop + (r.bottom - dr.bottom + pad));
}

export function moveTo(i: number, center = false) {
  if (!get().view?.lines.length) return;
  update({ cur: Math.max(0, Math.min(get().view!.lines.length - 1, i)) });
  reveal(center);
}

export function jumpHunk(dir: number) {
  const hs = get().view?.hunks;
  if (!hs?.length) return;
  let k = -1;
  hs.forEach((h, i) => {
    if (h.at <= get().cur) k = i;
  });
  moveTo(hs[(k + dir + hs.length) % hs.length].at);
}

// `{` and `}`: the blank line or hunk edge before and after, as the TUI's next_break.
export function jumpBreak(dir: number) {
  const v = get().view;
  if (!v?.lines.length) return;
  const edges = new Set<number>();
  v.lines.forEach((l, i) => {
    if (!l.text.trim()) edges.add(i);
  });
  v.hunks.forEach((h, k) => {
    edges.add(h.at);
    edges.add((v.hunks[k + 1]?.at ?? v.lines.length) - 1);
  });
  const all = [...edges].sort((a, b) => a - b);
  moveTo(
    dir > 0
      ? (all.find((i) => i > get().cur) ?? v.lines.length - 1)
      : ([...all].reverse().find((i) => i < get().cur) ?? 0),
  );
}

export function jumpFile(dir: number) {
  if (!get().files.length) return;
  const i = get().files.findIndex((f) => f.path === get().curPath);
  openFile(
    get().files[(i + dir + get().files.length) % get().files.length].path,
    null,
    true,
  );
}

export function jumpComment(dir: number) {
  const v = get().view,
    notes = viewNotes();
  if (!v || !notes.length) return;
  const idx = notes
    .map((n) =>
      v.lines.findIndex((l) =>
        n.removed
          ? l.kind === "del" && l.old === n.line
          : l.kind !== "del" && l.new === n.line,
      ),
    )
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);
  const next =
    dir > 0
      ? (idx.find((i) => i > get().cur) ?? idx[0])
      : ([...idx].reverse().find((i) => i < get().cur) ?? idx.at(-1));
  if (next != null) moveTo(next, true);
}
