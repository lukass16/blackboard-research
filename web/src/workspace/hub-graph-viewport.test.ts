import assert from "node:assert/strict";
import { test } from "node:test";
import type { HubLayout } from "./hub-graph.js";
import {
  contentBounds,
  fitViewBox,
  panViewBox,
  viewBoxScale,
  wheelZoomFactor,
  zoomViewBoxAt,
} from "./hub-graph-viewport.js";

const layout: HubLayout = {
  width: 560,
  height: 480,
  cx: 280,
  cy: 220,
  nodes: [
    {
      key: "a",
      kind: "coordinator",
      x: 280,
      y: 220,
      r: 13,
      color: "#fff",
      active: false,
      role: "Lead",
      lines: [{ id: "name", text: "lead" }],
      lx: 280,
      ly: 249,
      anchor: "middle",
    },
  ],
  edges: [],
};

test("zoom at a point keeps that layout coordinate fixed under the cursor", () => {
  const start = { x: 0, y: 0, w: 560, h: 480 };
  const at = { x: 0.25, y: 0.5 };
  const beforeX = start.x + at.x * start.w;
  const beforeY = start.y + at.y * start.h;
  const zoomed = zoomViewBoxAt(start, layout, at, 2);
  const afterX = zoomed.x + at.x * zoomed.w;
  const afterY = zoomed.y + at.y * zoomed.h;
  assert.ok(Math.abs(afterX - beforeX) < 1e-9);
  assert.ok(Math.abs(afterY - beforeY) < 1e-9);
  assert.ok(viewBoxScale(zoomed, layout) > viewBoxScale(start, layout));
});

test("pan moves the viewBox opposite drag in pixel space", () => {
  const start = { x: 40, y: 20, w: 200, h: 200 };
  const moved = panViewBox(start, layout, { x: 56, y: 0 }, { w: 560, h: 480 });
  assert.equal(moved.w, start.w);
  assert.ok(moved.x < start.x);
  assert.equal(moved.y, start.y);
});

test("fit sizes a caption by its text, not a fixed width", () => {
  assert.ok(contentBounds(layout).w < 120);
});

test("fit and wheel helpers stay in sane ranges", () => {
  const fit = fitViewBox(layout);
  assert.ok(fit.w > 0 && fit.h > 0);
  assert.ok(fit.w >= layout.width / 3.5 - 1);
  assert.ok(fit.w <= layout.width / 0.35 + 1);
  assert.ok(wheelZoomFactor(-120) > 1);
  assert.ok(wheelZoomFactor(120) < 1);
});
