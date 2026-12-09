import assert from "node:assert/strict";
import { test } from "node:test";
import { layoutTree, type TreeSpec } from "./tree-layout.js";

const spec = (key: string, parent?: string): TreeSpec => ({
  key,
  parent,
  label: key,
  title: key,
  size: "medium",
  filled: false,
});

test("a parent sits over its children, one level above them", () => {
  const { nodes } = layoutTree([spec("a"), spec("b", "a"), spec("c", "a"), spec("d", "a")]);
  const at = (key: string) => nodes.find((node) => node.key === key);
  assert.equal(at("a")?.x, ((at("b")?.x ?? 0) + (at("d")?.x ?? 0)) / 2);
  assert.ok((at("b")?.y ?? 0) > (at("a")?.y ?? 0));
  assert.equal(at("b")?.y, at("c")?.y);
});

test("each child gets a curve from its parent; roots have none", () => {
  const { edges } = layoutTree([spec("a"), spec("b", "a"), spec("c")]);
  assert.deepEqual(
    edges.map((edge) => edge.key),
    ["a>b"],
  );
  assert.match(edges[0]?.d ?? "", /^M[\d.]+ [\d.]+C/);
});

test("separate roots sit side by side", () => {
  const { nodes, width } = layoutTree([spec("a"), spec("b")]);
  assert.ok((nodes[1]?.x ?? 0) > (nodes[0]?.x ?? 0));
  assert.ok(width > 0);
});

test("captions are wrapped only when asked for", () => {
  const long = { ...spec("a"), label: "A rather long caption that wraps" };
  assert.equal(layoutTree([long]).nodes[0]?.lines.length, 0);
  assert.ok((layoutTree([long], true).nodes[0]?.lines.length ?? 0) > 1);
});
