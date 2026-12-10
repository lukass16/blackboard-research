import assert from "node:assert/strict";
import { test } from "node:test";
import { applyLab } from "./model";
import { citeClaim, claimTone, marksIn, paperHtml, readPaper, TONE_COLOR } from "./paper";
import { frameAt, SEED_PARAGRAPHS } from "./seed";

test("each claim is a highlight on its passage, and a cite carries that passage", () => {
  const frame = frameAt(4200);
  const html = paperHtml(frame.title, SEED_PARAGRAPHS, frame.claims, frame.selected);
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
  assert.equal(readPaper(html)?.selected, frame.selected);
  assert.equal(readPaper(html)?.claims.length, frame.claims.length);
});

test("overrule strikes a reading and keeps the highlight", () => {
  const frame = frameAt(2600);
  const made = frame.claims[0];
  const novel = frame.claims[1];
  assert.ok(made && novel);
  const html = paperHtml(frame.title, SEED_PARAGRAPHS, [
    made,
    applyLab(novel, "overrule", "We read it differently."),
  ]);
  const marks = marksIn(html);
  assert.equal(marks.length, 2);
  assert.match(marks[1]?.comment ?? "", /\u0336/);
  assert.equal(
    readPaper(html)?.claims[1]?.checks.some((check) => check.struck),
    true,
  );
});

test("each highlight takes its claim's tone", () => {
  const frame = frameAt(2600);
  const marks = marksIn(paperHtml(frame.title, SEED_PARAGRAPHS, frame.claims, frame.selected));
  assert.equal(marks[0]?.color, TONE_COLOR.claim);
  assert.equal(marks[1]?.color, TONE_COLOR.fail);
  const novel = frame.claims[1];
  assert.ok(novel);
  assert.equal(
    claimTone({ ...novel, checks: novel.checks.filter((check) => check.status !== "fail") }),
    "partial",
  );
});
