// SPDX-License-Identifier: Apache-2.0
import { test } from "node:test";
import assert from "node:assert/strict";

const { posted } = await import("../src/features/review/posted.ts");

test("the toast says when inline comments went in the body", () => {
  assert.equal(posted("2 inline"), "Review posted");
  assert.match(posted("in the body"), /in the review body/);
});
