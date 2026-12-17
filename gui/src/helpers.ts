export const esc = (s: unknown) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
// A small fzf: every character of the query in order, words and the basename favoured.
export function fuzzy(q: string, s: string) {
  if (!q) return { score: 0, pos: [] };
  const smart = q !== q.toLowerCase(),
    hay = smart ? s : s.toLowerCase(),
    needle = smart ? q : q.toLowerCase();
  const whole = hay.lastIndexOf(needle);
  if (whole >= 0)
    return {
      score:
        200 -
        whole +
        (whole === 0 || /[\/._\- ]/.test(hay[whole - 1]) ? 40 : 0) -
        s.length / 10,
      pos: [...Array(needle.length)].map((_, i) => whole + i),
    };
  const pos = [];
  let from = 0,
    score = 0,
    prev = -2;
  for (const c of needle) {
    const j = hay.indexOf(c, from);
    if (j < 0) return null;
    score += j === prev + 1 ? 12 : 4;
    if (j === 0 || /[\/._\- ]/.test(hay[j - 1])) score += 10;
    score -= Math.min(6, j - from);
    pos.push(j);
    prev = j;
    from = j + 1;
  }
  const base = s.lastIndexOf("/");
  if (pos[0] > base) score += 15;
  return { score: score - s.length / 20, pos };
}

/** `text` with the matched positions wrapped, for result rows. */
export function marked(text: string, pos: number[], offset = 0) {
  const at = new Set(pos.map((p) => p - offset));
  let out = "",
    open = false;
  [...text].forEach((c, i) => {
    const on = at.has(i);
    if (on !== open) {
      out += on ? "<b>" : "</b>";
      open = on;
    }
    out += esc(c);
  });
  return out + (open ? "</b>" : "");
}

export const home = (p?: string | null) =>
  (p || "").replace(/^\/home\/[^/]+/, "~");
