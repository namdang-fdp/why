// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";

const { selectedCode } = await import("../src/features/review/visual.ts");
const lines = [
  { kind: "context", text: "a" },
  { kind: "del", text: "old1" },
  { kind: "del", text: "old2" },
  { kind: "add", text: "  new" },
];

test("a selection copies the new code, in either direction", () => {
  assert.deepEqual(selectedCode(lines, 0, 3), ["a", "  new"]);
  assert.deepEqual(selectedCode(lines, 3, 0), ["a", "  new"]);
  assert.deepEqual(selectedCode(lines, 3, 3), ["  new"]);
});

test("a selection of removed lines only copies them", () => {
  assert.deepEqual(selectedCode(lines, 1, 2), ["old1", "old2"]);
  const blank = [{ kind: "context", text: "" }, ...lines.slice(1, 3)];
  assert.deepEqual(selectedCode(blank, 0, 2), ["", "old1", "old2"]);
});
