import type { Line } from "@/bridge/client";

// follow finds line l again in a new diff: same kind and text, nearest its old
// number, or -1. Numbers alone match a different line once the agent inserts one.
export function follow(lines: Line[], l: Line): number {
  const at = (x: Line) => x.new || x.old;
  let best = -1;
  lines.forEach((x, i) => {
    if (x.kind !== l.kind || x.text !== l.text) return;
    if (best < 0 || Math.abs(at(x) - at(l)) < Math.abs(at(lines[best]) - at(l)))
      best = i;
  });
  return best;
}
