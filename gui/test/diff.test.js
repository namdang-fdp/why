import { test } from "node:test";
import assert from "node:assert/strict";
import { pairRows } from "../src/features/review/pairRows.ts";

const view = {
  lines: ["context", "del", "del", "add", "add", "context"].map((kind) => ({
    kind,
  })),
  hunks: [{ at: 0 }, { at: 4 }],
};

test("split rows preserve both line indices and stop pairing at a hunk boundary", () => {
  assert.deepEqual(pairRows(view, true), [
    [0, 0],
    [1, 3],
    [2, -1],
    [-1, 4],
    [5, 5],
  ]);
});

test("unified rows preserve wire order for comments and cursor navigation", () => {
  assert.deepEqual(pairRows(view, false), [[0], [1], [2], [3], [4], [5]]);
});
