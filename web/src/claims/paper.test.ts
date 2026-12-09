import assert from "node:assert/strict";
import { test } from "node:test";
import { citeClaim, marksIn, paperHtml } from "./paper";
import { frameAt, SEED_PARAGRAPHS } from "./seed";

test("each claim is a highlight on its passage, and a cite carries that passage", () => {
  const frame = frameAt(4200);
  const html = paperHtml(frame.title, SEED_PARAGRAPHS, frame.claims);
  const marks = marksIn(html);
  assert.deepEqual(
    marks.map((mark) => mark.id),
    frame.claims.map((claim) => claim.id),
  );
  const novel = frame.claims[1];
  assert.ok(novel);
  assert.equal(marks[1]?.quote, novel.excerpt);
  assert.match(marks[1]?.comment ?? "", /The targets were new/);
  assert.match(citeClaim(novel), /The targets were new/);
  assert.match(citeClaim(novel), /new to the lab/);
});
