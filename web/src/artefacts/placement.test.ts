import assert from "node:assert/strict";
import { test } from "node:test";
import { otherPlacement, placementForOpen } from "./placement";

test("an artefact opens in the sidebar when none is on screen", () => {
  assert.equal(placementForOpen(undefined), "sidebar");
});

test("opening another artefact keeps the placement of the one on screen", () => {
  assert.equal(placementForOpen("central"), "central");
  assert.equal(placementForOpen("sidebar"), "sidebar");
});

test("a requested placement wins over where the shown one is", () => {
  assert.equal(placementForOpen(undefined, "central"), "central");
  assert.equal(placementForOpen("central", "sidebar"), "sidebar");
});

test("the button swaps central and sidebar, and swapping twice returns", () => {
  assert.equal(otherPlacement("sidebar"), "central");
  assert.equal(otherPlacement(otherPlacement("sidebar")), "sidebar");
});
