import assert from "node:assert/strict";
import { test } from "node:test";
import { hexToHsv, hsvToHex, isHex } from "./color.js";

test("hex and hsv convert both ways", () => {
  assert.deepEqual(hexToHsv("#ff0000"), { h: 0, s: 100, v: 100 });
  assert.deepEqual(hexToHsv("#808080"), { h: 0, s: 0, v: 50 });
  assert.equal(hsvToHex({ h: 120, s: 100, v: 100 }), "#00ff00");
  assert.equal(hsvToHex({ h: 0, s: 0, v: 100 }), "#ffffff");
  assert.equal(hsvToHex({ h: 200, s: 50, v: 0 }), "#000000");
  // A palette color survives a round trip to within a few steps per channel.
  const back = hsvToHex(hexToHsv("#8eb4d4"));
  for (const start of [1, 3, 5]) {
    const diff =
      Number.parseInt(back.slice(start, start + 2), 16) -
      Number.parseInt("#8eb4d4".slice(start, start + 2), 16);
    assert.ok(Math.abs(diff) <= 3);
  }
});

test("only a full six-digit hex counts as a color", () => {
  assert.equal(isHex("#a1B2c3"), true);
  assert.equal(isHex("#abc"), false);
  assert.equal(isHex("a1b2c3"), false);
});
