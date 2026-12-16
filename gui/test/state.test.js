// SPDX-License-Identifier: Apache-2.0
//
// The pure helpers of gui/ui/state.js, under `node --test` (make test-js).
// state.js reads browser globals when it loads, so stub them, then import it.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.window = {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
const { esc, fuzzy, marked, home } = await import("../ui/state.js");

test("esc escapes what HTML would read", () => {
  assert.equal(esc(`<a href="x">&</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  assert.equal(esc(42), "42");
});

test("fuzzy: empty query matches everything", () => {
  assert.deepEqual(fuzzy("", "src/a.go"), { score: 0, pos: [] });
});

test("fuzzy: a whole substring is found where it last starts", () => {
  assert.deepEqual(fuzzy("main", "cmd/why/main.go").pos, [8, 9, 10, 11]);
});

test("fuzzy: letters in order match, out of order do not", () => {
  assert.deepEqual(fuzzy("rvw", "internal/reviewer").pos, [4, 11, 14]);
  assert.equal(fuzzy("wvr", "internal/reviewer"), null);
});

test("fuzzy: smart case", () => {
  assert.ok(fuzzy("readme", "README.md"));
  assert.equal(fuzzy("Readme", "readme.md"), null);
});

test("fuzzy: a match at the start of a word scores higher", () => {
  assert.ok(fuzzy("ab", "x/ab").score > fuzzy("ab", "xxab").score);
});

test("marked wraps matched runs and escapes the rest", () => {
  assert.equal(marked("a<b>c", [0, 1, 4]), "<b>a&lt;</b>b&gt;<b>c</b>");
  assert.equal(marked("xyz", [5, 6], 5), "<b>xy</b>z");
});

test("home shortens a home directory to ~", () => {
  assert.equal(home("/home/you/code/why"), "~/code/why");
  assert.equal(home("/srv/why"), "/srv/why");
  assert.equal(home(null), "");
});
