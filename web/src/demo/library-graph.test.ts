import assert from "node:assert/strict";
import { test } from "node:test";
import { CLAIMS, claimLinks } from "./a-lab/knowledge";
import { PASSAGES } from "./a-lab/paper";
import { HEIGHT, LIBRARY_EDGES, libraryNodes, PDF_PASSAGE, WIDTH } from "./LibraryGraph";

const nodes = libraryNodes(() => false);

test("the full graph holds every claim in the library, once", () => {
  const rows = nodes.flatMap((node) => node.rows.map((row) => row.id)).sort();
  assert.deepEqual(rows, CLAIMS.map((row) => row.id).sort());
});

test("every library link between two nodes is drawn, and only the correction's arrive late", () => {
  const nodeOf = (row: string) => nodes.find((node) => node.rows.some((item) => item.id === row))?.id;
  for (const link of claimLinks()) {
    const from = nodeOf(link.source);
    const to = nodeOf(link.target);
    if (from === to) continue;
    assert.ok(
      LIBRARY_EDGES.some((edge) => edge.from === from && edge.to === to && edge.kind === link.kind),
      link.id,
    );
  }
  for (const edge of LIBRARY_EDGES)
    assert.equal(edge.late, [edge.from, edge.to].includes("p-correction"), edge.id);
});

test("nodes sit inside the frame, apart, and Show in the PDF names a real passage", () => {
  for (const [index, a] of nodes.entries()) {
    assert.ok(a.x > 60 && a.x < WIDTH - 60 && a.y > 40 && a.y < HEIGHT - 40, a.id);
    for (const b of nodes.slice(index + 1))
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 90, `${a.id} ${b.id}`);
  }
  for (const node of nodes.filter((item) => item.passage))
    assert.ok(
      PASSAGES.some((item) => item.id === PDF_PASSAGE[node.id]),
      node.id,
    );
});

test("an edited claim wears a ring in the full graph", () => {
  const edited = libraryNodes((id) => id === "c1");
  assert.equal(edited.find((node) => node.id === "c1")?.ring, true);
  assert.equal(edited.find((node) => node.id === "c2")?.ring, false);
});
