import assert from "node:assert/strict";
import { test } from "node:test";
import { ANSWERS, clock, intentOf, revealed, SPEED, SUGGESTIONS, workedMs } from "./a-lab/conversation";
import { C1, C2, C2_CHECKS, claimOf, PASSAGES } from "./a-lab/paper";
import { atBottom } from "./follow";
import { saveRead } from "./yours";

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
    const lit = answer.steps.flatMap((step) => [
      ...(step.lit ?? []),
      ...(step.at ? [{ passage: step.at }] : []),
    ]);
    for (const item of lit) assert.ok(known.has(item.passage), item.passage);
  }
});

test("the chat follows new content only while the reader is at the end", () => {
  assert.equal(atBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 }), true);
  assert.equal(atBottom({ scrollHeight: 1000, scrollTop: 570, clientHeight: 400 }), true);
  assert.equal(atBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 }), false);
});

test("a passage that bears on a claim opens that claim; the title and abstract bear on both", () => {
  assert.equal(claimOf(C1.passage), C1);
  assert.equal(claimOf(C2.passage), C2);
  assert.equal(claimOf("simulated"), C2);
  assert.equal(claimOf("title"), undefined);
  assert.equal(claimOf("headline"), undefined);
});

test("the reader's read keeps only what differs from Blackboard's", () => {
  const edited = saveRead({}, "c2", C2.text, "  The targets  were known. ", "");
  assert.deepEqual(edited, { c2: { text: "The targets were known." } });
  const noted = saveRead(edited, "c1", C1.text, C1.text, "Check the 2026 correction");
  assert.deepEqual(noted.c1, { note: "Check the 2026 correction" });
  assert.deepEqual(saveRead(noted, "c2", C2.text, C2.text, " "), { c1: noted.c1 });
});

test("the read builds its card one step at a time: the claims, each check, then the verdicts", () => {
  const read = ANSWERS.read;
  const order = read.steps.flatMap((step) => (step.reveal ? [step.reveal] : []));
  assert.deepEqual(order, ["c1", "c2", ...C2_CHECKS.map((check) => `check:${check.id}`), "verdicts"]);
  assert.equal(revealed(read, 0, false).size, 0);
  assert.deepEqual([...revealed(read, 4, false)], ["c1", "c2"]);
  assert.ok(revealed(read, 0, true).has("verdicts"));
});

test("passages build up over the run: no step lights them all at once", () => {
  const counts = ANSWERS.read.steps.map((step) => step.lit?.length ?? 0);
  assert.ok(counts.every((count) => count <= 2));
  assert.ok(ANSWERS.read.steps.length >= 8);
});

test("the run says how long it took, and how much faster it plays", () => {
  assert.equal(clock(48_000), "48s");
  assert.equal(clock(134_000), "2m 14s");
  assert.ok(workedMs(ANSWERS.read) > 60_000);
  assert.equal(SPEED, 10);
});

test("after the read, asking how the claims connect opens the graph the read built, with no run of its own", () => {
  assert.equal(intentOf("How do these claims connect?", true), "graph");
  assert.equal(intentOf("Show me the graph", true), "graph");
  assert.ok(!("graph" in ANSWERS));
  assert.ok(!("connect" in ANSWERS));
});
