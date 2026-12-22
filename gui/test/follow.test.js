import { test } from "node:test";
import assert from "node:assert/strict";
import { follow } from "../src/features/review/follow.ts";

const l = (kind, old, nw, text) => ({ kind, old, new: nw, text });

test("follow: a line pushed down by an insert is found by its text", () => {
  const was = l("add", 0, 3, "retry()");
  const now = [l("context", 1, 1, "a"), l("add", 0, 2, "new"), l("add", 0, 3, "other"), l("add", 0, 4, "retry()")];
  assert.equal(follow(now, was), 3);
});

test("follow: the same number with other text is not the line", () => {
  assert.equal(follow([l("add", 0, 3, "other")], l("add", 0, 3, "retry()")), -1);
});

test("follow: of repeated lines, the nearest one wins", () => {
  const now = [l("context", 1, 1, "}"), l("context", 9, 9, "}"), l("context", 20, 20, "}")];
  assert.equal(follow(now, l("context", 10, 10, "}")), 1);
});

test("follow: a removed line keeps its kind", () => {
  assert.equal(follow([l("add", 0, 2, "x"), l("del", 2, 0, "x")], l("del", 2, 0, "x")), 1);
});
