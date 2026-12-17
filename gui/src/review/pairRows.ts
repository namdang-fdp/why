import type { FileView } from "../bridge/client";
// Keep each pair inside its hunk so inline notes stay attached to their side.
export function pairRows(view: FileView, split: boolean) {
  const rows: number[][] = [];
  const starts = new Set(view.hunks.map((h) => h.at));
  const lines = view.lines;
  for (let i = 0; i < lines.length;) {
    if (!split || lines[i].kind === "context") {
      rows.push(split ? [i, i] : [i]);
      i++;
      continue;
    }
    const left: number[] = [],
      right: number[] = [];
    const start = i;
    while (lines[i]?.kind === "del" && (i === start || !starts.has(i)))
      left.push(i++);
    while (lines[i]?.kind === "add" && (i === start || !starts.has(i)))
      right.push(i++);
    for (let j = 0; j < Math.max(left.length, right.length); j++)
      rows.push([left[j] ?? -1, right[j] ?? -1]);
  }
  return rows;
}
