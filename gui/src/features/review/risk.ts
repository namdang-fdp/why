import { get, update } from "@/app/store";
import * as be from "@/bridge/client";
import type { Risk } from "@/app/store";
export async function loadRisk() {
  const r = get().review;
  if (!r) return;
  const res = await be
    .call("risk", { cwd: r.cwd, base: r.base, target: r.target })
    .catch(() => null);
  if (!res || r !== get().review) return;
  const paths = get().files.map((f) => f.path),
    found = new Map<string, Risk>();
  let cur: Risk | null = null;
  for (const line of res.text.split("\n")) {
    if (/^ \S/.test(line)) {
      const rest = line.slice(1),
        p = paths.find((x) => rest.startsWith(x + "  "));
      cur = p ? { summary: rest.slice(p.length).trim(), places: [] } : null;
      if (p && cur) found.set(p, cur);
    } else if (cur) {
      const m = /^\s+(\d+)\s+(\S)\s/.exec(line);
      if (m) cur.places.push({ line: +m[1], added: m[2] === "+" });
      else if (!line.trim()) cur = null;
    }
  }
  update({ risk: found });
}
