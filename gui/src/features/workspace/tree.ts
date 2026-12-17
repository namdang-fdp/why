import { get, update, type Row } from "@/app/store";
import { ancestors } from "../review/files";
export function toggleDir(path: string) {
  const open = new Set(get().open);
  if (open.has(path)) open.delete(path);
  else open.add(path);
  update({ open });
}
export function buildTree() {
  const changed = new Map(get().files.map((f) => [f.path, f]));
  const paths =
    get().treeMode === "changed" || get().review?.kind === "pr"
      ? [...changed.keys()]
      : [...new Set([...get().allFiles, ...changed.keys()])];
  const total = new Map(),
    touched = new Map();
  for (const p of paths)
    for (const d of ancestors(p)) {
      total.set(d, (total.get(d) || 0) + 1);
      const c = changed.get(p);
      if (c) {
        const t = touched.get(d) || { n: 0, added: 0 };
        t.n++;
        t.added += Number(c.status === "added");
        touched.set(d, t);
      }
    }
  type Node = {
    name: string;
    d: Map<string, Node>;
    f: { name: string; path: string }[];
  };
  const root: Node = { name: "", d: new Map(), f: [] };
  for (const p of paths.sort()) {
    const parts = p.split("/");
    let n = root;
    for (const k of parts.slice(0, -1)) {
      if (!n.d.has(k)) n.d.set(k, { d: new Map(), f: [], name: k });
      n = n.d.get(k)!;
    }
    n.f.push({ name: parts.at(-1)!, path: p });
  }
  const rows: Row[] = [],
    byName = (a: { name: string }, b: { name: string }) =>
      a.name.localeCompare(b.name);
  (function walk(n: Node, depth: number, prefix: string) {
    for (const d of [...n.d.values()].sort(byName)) {
      let node = d,
        label = d.name,
        path = prefix ? `${prefix}/${d.name}` : d.name;
      while (!node.f.length && node.d.size === 1) {
        [node] = node.d.values();
        label += "/" + node.name;
        path += "/" + node.name;
      }
      const open = get().open.has(path),
        t = touched.get(path);
      rows.push({
        dir: true,
        path,
        label,
        depth,
        open,
        hot: !!t,
        fresh: !!t && t.added === t.n && t.n === total.get(path),
      });
      if (open) walk(node, depth + 1, path);
    }
    for (const f of n.f.sort(byName))
      rows.push({ path: f.path, label: f.name, depth, c: changed.get(f.path) });
  })(root, 0, "");
  return rows;
}
