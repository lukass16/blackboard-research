import assert from "node:assert/strict";
import { test } from "node:test";
import { fullLayout } from "./ClaimGraph";
import { type FullEdge, type FullNode, timeline } from "./FullGraph";

const node = (id: string, kind: FullNode["kind"], late = false): FullNode => ({
  id,
  label: id,
  kind,
  late,
  x: 0,
  y: 0,
  kicker: "",
  rows: [],
});

test("the full graph builds in order: papers, then claims, then links, then what arrived late", () => {
  const nodes = [node("p", "paper"), node("c1", "claim"), node("c2", "claim"), node("late", "paper", true)];
  const edges: FullEdge[] = [
    { id: "a", from: "p", to: "c1", kind: "support" },
    { id: "b", from: "c1", to: "c2", kind: "depend" },
    { id: "c", from: "late", to: "c2", kind: "conflict", late: true },
  ];
  const at = timeline(nodes, edges);
  const time = (id: string) => at.nodeAt.get(id) ?? Number.NaN;
  const link = (id: string) => at.edgeAt.get(id) ?? Number.NaN;
  assert.ok(time("p") < time("c1"));
  assert.equal(time("c1"), time("c2"));
  assert.ok(time("c1") < link("a") && link("a") < link("b"));
  assert.ok(link("b") < time("late") && time("late") < link("c"));
  assert.ok(link("c") < at.pulse && at.pulse < at.risk);
});

test("an uploaded paper's 3 to 5 claims, and one more, sit under it inside the frame and apart", () => {
  for (const count of [1, 2, 3, 4, 5, 6]) {
    const layout = fullLayout(count);
    assert.equal(layout.claims.length, count);
    const spots = [layout.paper, ...layout.claims, ...layout.claims.map((claim) => claim.note)];
    for (const spot of spots) {
      assert.ok(
        spot.x >= 40 && spot.x <= 960 && spot.y >= 20 && spot.y <= 580,
        `${count}: ${spot.x},${spot.y}`,
      );
    }
    for (const [index, a] of layout.claims.entries())
      for (const b of layout.claims.slice(index + 1))
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 90, `${count}`);
  }
});
