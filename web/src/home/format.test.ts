import assert from "node:assert/strict";
import { test } from "node:test";
import { lastOpenedText, progressText } from "./format";

test("last opened reads as relative time", () => {
  const now = Date.UTC(2026, 0, 10, 12);
  assert.equal(lastOpenedText(undefined, now), "Not opened yet");
  assert.equal(lastOpenedText(now - 5_000, now), "Opened just now");
  assert.equal(lastOpenedText(now - 2 * 3_600_000, now), "Opened 2 hours ago");
  assert.equal(lastOpenedText(now - 86_400_000, now), "Opened yesterday");
});

test("progress counts questions and findings", () => {
  assert.equal(progressText({ questions: 0, open: 0, findings: 0 }), "No research yet");
  assert.equal(progressText({ questions: 3, open: 1, findings: 2 }), "1 open question · 2 findings");
});
