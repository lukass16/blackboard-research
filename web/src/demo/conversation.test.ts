import assert from "node:assert/strict";
import { test } from "node:test";
import { ANSWERS, intentOf, SUGGESTIONS } from "./a-lab/conversation";
import { PASSAGES } from "./a-lab/paper";
import { atBottom } from "./follow";

test("the first message always reads the paper", () => {
  assert.equal(intentOf("hello", false), "read");
  assert.equal(intentOf("How do these claims connect?", false), "read");
});

test("each suggestion gets its own answer", () => {
  for (const item of SUGGESTIONS) assert.equal(intentOf(item.label, true), item.intent, item.label);
});

test("questions the demo cannot answer point to the workspace", () => {
  assert.equal(intentOf("What's the weather in Riga?", true), "other");
  assert.equal(ANSWERS.other.card, "workspace");
});

test("every passage an answer lights is on the PDF", () => {
  const known = new Set(PASSAGES.map((item) => item.id));
  for (const answer of Object.values(ANSWERS)) {
    const lit = [...answer.steps.flatMap((step) => step.lit ?? []), ...(answer.lit ?? [])];
    for (const item of lit) assert.ok(known.has(item.passage), item.passage);
  }
});

test("the chat follows new content only while the reader is at the end", () => {
  assert.equal(atBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }), true);
  assert.equal(atBottom({ scrollHeight: 1000, scrollTop: 570, clientHeight: 400 }), true);
  assert.equal(atBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 }), false);
});
