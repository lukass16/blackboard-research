import assert from "node:assert/strict";
import { test } from "node:test";
import { advanceBaseline, diffBlocks } from "./review-diff";

test("identical notes have no hunks", () => {
  assert.deepEqual(diffBlocks(["a", "b"], ["a", "b"]), []);
});

test("a rewritten block is one hunk with both sides", () => {
  assert.deepEqual(diffBlocks(["a", "b", "c"], ["a", "B", "c"]), [
    { oldFrom: 1, oldTo: 2, newFrom: 1, newTo: 2 },
  ]);
});

test("an inserted block has an empty old side", () => {
  assert.deepEqual(diffBlocks(["a", "c"], ["a", "b", "c"]), [{ oldFrom: 1, oldTo: 1, newFrom: 1, newTo: 2 }]);
});

test("a deleted block has an empty new side", () => {
  assert.deepEqual(diffBlocks(["a", "b", "c"], ["a", "c"]), [{ oldFrom: 1, oldTo: 2, newFrom: 1, newTo: 1 }]);
});

test("separate edits are separate hunks", () => {
  assert.deepEqual(diffBlocks(["a", "b", "c", "d"], ["A", "b", "c", "D"]), [
    { oldFrom: 0, oldTo: 1, newFrom: 0, newTo: 1 },
    { oldFrom: 3, oldTo: 4, newFrom: 3, newTo: 4 },
  ]);
});

test("a new note is all added, an emptied note is all removed", () => {
  assert.deepEqual(diffBlocks([], ["a", "b"]), [{ oldFrom: 0, oldTo: 0, newFrom: 0, newTo: 2 }]);
  assert.deepEqual(diffBlocks(["a", "b"], []), [{ oldFrom: 0, oldTo: 2, newFrom: 0, newTo: 0 }]);
});

test("a user edit beside an agent change advances the baseline and leaves the agent's mark", () => {
  const before = ["a", "b", "c"];
  const oldBlocks = ["a", "B", "c"];
  const advanced = advanceBaseline(before, oldBlocks, ["a", "B", "C"]);
  assert.deepEqual(advanced, ["a", "b", "C"]);
  assert.deepEqual(diffBlocks(advanced, ["a", "B", "C"]), [{ oldFrom: 1, oldTo: 2, newFrom: 1, newTo: 2 }]);
});

test("a user edit inside an agent-changed block leaves the baseline alone", () => {
  assert.deepEqual(advanceBaseline(["a", "b", "c"], ["a", "B", "c"], ["a", "B2", "c"]), ["a", "b", "c"]);
});

test("an edit below an agent removal lands on the right baseline block", () => {
  const advanced = advanceBaseline(["a", "b", "c"], ["a", "c"], ["a", "C"]);
  assert.deepEqual(advanced, ["a", "b", "C"]);
  assert.deepEqual(diffBlocks(advanced, ["a", "C"]), [{ oldFrom: 1, oldTo: 2, newFrom: 1, newTo: 1 }]);
});

test("a block the user adds or deletes is not marked", () => {
  assert.deepEqual(advanceBaseline(["a", "b"], ["a", "b"], ["a", "x", "b"]), ["a", "x", "b"]);
  assert.deepEqual(advanceBaseline(["a", "b"], ["a", "b"], ["a"]), ["a"]);
});
