import assert from "node:assert/strict";
import { test } from "node:test";
import { COLORS, cleanOptions, DEFAULT_OPTIONS, OPTION_LIMITS, TOOLS } from "./tools.js";

test("there are four tools: text, draw, highlight, erase", () => {
  assert.deepEqual(TOOLS, ["text", "draw", "highlight", "erase"]);
});

test("options from outside are clamped, and a bad color falls back", () => {
  assert.deepEqual(cleanOptions({}), DEFAULT_OPTIONS);
  const wild = cleanOptions({ color: "url(x)", penWidth: 999, textSize: -5 });
  assert.equal(wild.color, DEFAULT_OPTIONS.color);
  assert.equal(wild.penWidth, OPTION_LIMITS.penWidth.max);
  assert.equal(wild.textSize, OPTION_LIMITS.textSize.min);
  assert.equal(cleanOptions({ penWidth: Number.NaN }).penWidth, OPTION_LIMITS.penWidth.min);
});

test("colors are strong, not pastel, and the default is one of them", () => {
  assert.equal(COLORS.length, 5);
  assert.ok(COLORS.includes(DEFAULT_OPTIONS.color));
  for (const hex of COLORS) {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const saturation = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
    assert.ok(saturation >= 0.6, hex);
  }
});
