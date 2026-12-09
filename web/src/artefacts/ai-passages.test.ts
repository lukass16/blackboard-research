import assert from "node:assert/strict";
import { test } from "node:test";
import { readAiPassages } from "./ai-passages";

test("passages come from the row's pangram_passages meta", () => {
  const meta = { pangram_passages: JSON.stringify([{ text: "A claim.", score: 0.9 }]) };
  assert.deepEqual(readAiPassages(meta), [{ text: "A claim.", score: 0.9 }]);
});

test("scores are clamped and malformed entries are dropped", () => {
  const meta = {
    pangram_passages: JSON.stringify([
      { text: "high", score: 3 },
      { text: "  ", score: 0.5 },
      { text: "no score" },
      null,
    ]),
  };
  assert.deepEqual(readAiPassages(meta), [{ text: "high", score: 1 }]);
});

test("missing or broken meta means no passages", () => {
  assert.deepEqual(readAiPassages(undefined), []);
  assert.deepEqual(readAiPassages({ pangram_passages: "not json" }), []);
  assert.deepEqual(readAiPassages({ pangram_passages: "{}" }), []);
});
