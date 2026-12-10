import assert from "node:assert/strict";
import { test } from "node:test";
import { CLAIMS, claimLinks, PAPERS, ROWS } from "./a-lab/knowledge";
import { PASSAGES } from "./a-lab/paper";

const ids = new Set(ROWS.map((row) => row.id));

test("row ids are unique", () => {
  assert.equal(ids.size, ROWS.length);
});

test("every claim has an excerpt and belongs to a paper with a link, except the lab's own", () => {
  for (const claim of CLAIMS) {
    assert.ok(claim.excerpt.length > 30, claim.id);
    if (claim.from === "lab" && !claim.paper) continue;
    const paper = PAPERS.find((row) => row.id === claim.paper);
    assert.ok(paper, `${claim.id} has paper ${claim.paper}`);
    assert.match(paper.url, /^https:\/\//);
  }
});

test("every claim link points at a claim in the library, never at itself", () => {
  const claims = new Set(CLAIMS.map((row) => row.id));
  for (const link of claimLinks()) {
    assert.ok(claims.has(link.target), link.id);
    assert.notEqual(link.source, link.target);
  }
});

test("A-Lab claims quote the PDF passages the reply highlights", () => {
  const texts = new Set(PASSAGES.map((item) => item.text));
  for (const claim of CLAIMS.filter((row) => row.paper === "p-alab"))
    assert.ok(texts.has(claim.excerpt), claim.id);
});

test("the correction narrows C1 and conflicts with C2, and the lab hypothesis rests on C2", () => {
  const links = claimLinks();
  const has = (source: string, kind: string, target: string) =>
    links.some((link) => link.source === source && link.kind === kind && link.target === target);
  assert.ok(has("corr-36", "qualify", "c1"));
  assert.ok(has("corr-novel", "conflict", "c2"));
  assert.ok(has("h1", "depend", "c2"));
});

test("the slide 10 accuracy example is not in the library", () => {
  for (const row of ROWS) assert.doesNotMatch(JSON.stringify(row), /95%|slide 10/i);
});
