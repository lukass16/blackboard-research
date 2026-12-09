import assert from "node:assert/strict";
import { test } from "node:test";
import { type Glyph, hitSpan } from "./text-hit";

const glyph = (text: string): Glyph => ({ text, left: 0, top: 0, width: 10, height: 10 });

test("the excerpt marks the glyphs that contain it, and misses a page that does not", () => {
  const glyphs = "The A-Lab synthesized 36 of 57 targets.".split(" ").map(glyph);
  const hits = hitSpan(glyphs, "synthesized 36 of 57 targets");
  assert.deepEqual(hits, [2, 3, 4, 5, 6]);
  assert.deepEqual(hitSpan(glyphs, "a sentence from another paper"), []);
});
