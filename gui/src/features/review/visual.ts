// SPDX-License-Identifier: Apache-2.0
//
// Visual mode: whole lines between where `v` was pressed and the cursor.
import type { Line } from "@/bridge/client";

/** The code of the selected lines. Removed lines are left out unless the rest is blank. */
export function selectedCode(lines: Line[], anchor: number, cur: number) {
  const picked = lines.slice(Math.min(anchor, cur), Math.max(anchor, cur) + 1);
  const kept = picked.filter((l) => l.kind !== "del");
  return (kept.some((l) => l.text.trim()) ? kept : picked).map((l) => l.text);
}
