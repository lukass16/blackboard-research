import assert from "node:assert/strict";
import { test } from "node:test";
import { CLAIMS, claimLinks, PAPERS } from "./a-lab/knowledge";

test("every library link names claims that exist, and every claim names a paper or the lab", () => {
  const ids = new Set(CLAIMS.map((row) => row.id));
  for (const link of claimLinks()) {
    assert.ok(ids.has(link.source), link.id);
    assert.ok(ids.has(link.target), link.id);
  }
  const papers = new Set(PAPERS.map((row) => row.id));
  for (const row of CLAIMS) assert.ok(row.from === "lab" || papers.has(row.paper), row.id);
});

test("the correction reaches the lab's hypothesis through C2", () => {
  const links = claimLinks();
  assert.ok(
    links.some((link) => link.source === "corr-novel" && link.target === "c2" && link.kind === "conflict"),
  );
  assert.ok(links.some((link) => link.source === "h1" && link.target === "c2" && link.kind === "depend"));
});
