import assert from "node:assert/strict";
import { test } from "node:test";
import { frameAt, isSeedDraft, linesAt, SEED_DRAFT, SEED_PARAGRAPHS } from "./seed";

test("the seeded link is the only thing that plays the recording", () => {
  assert.equal(isSeedDraft(SEED_DRAFT), true);
  assert.equal(isSeedDraft(`${SEED_DRAFT} and also this note`), false);
  assert.equal(isSeedDraft("https://arxiv.org/abs/1706.03762"), false);
});

test("the recording ends on the narrowed claim, the dropped novelty claim, and the methods card", () => {
  const last = frameAt(8000);
  assert.deepEqual(
    last.claims.map((claim) => claim.text),
    ["They made 36 of 57 targets.", "The targets were new.", "The model is 95% accurate."],
  );
  assert.equal(last.lens, "Methods");
  const novel = last.claims[1];
  assert.equal(novel?.lab?.verdict, "don't");
  assert.equal(novel?.checks.find((check) => check.id === "metric")?.status, "fail");
  assert.match(novel?.checks.find((check) => check.id === "metric")?.evidence ?? "", /new to the lab/);
  assert.equal(linesAt(0)[1], "Opening the paper.");
  assert.ok(SEED_PARAGRAPHS.some((paragraph) => paragraph.includes(novel?.excerpt ?? "missing")));
});
