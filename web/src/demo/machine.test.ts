import assert from "node:assert/strict";
import { test } from "node:test";
import { cueAt, LAST, progressAt, reduce, START, STATES, stateFromSearch } from "./machine";

test("next walks the states in order and stops at the last", () => {
  let demo = START;
  for (let state = 1; state <= LAST; state++) {
    demo = reduce(demo, { type: "next" });
    assert.equal(demo.state, state);
  }
  assert.deepEqual(reduce(demo, { type: "next" }), demo);
});

test("replaying keeps the state and changes the run", () => {
  const demo = reduce(START, { type: "go", state: 2 });
  const replayed = reduce(demo, { type: "replay" });
  assert.equal(replayed.state, 2);
  assert.notEqual(replayed.run, demo.run);
  assert.equal(reduce(demo, { type: "go", state: 2 }).state, 2);
});

test("the same clicks give the same state", () => {
  const clicks = [{ type: "next" }, { type: "next" }, { type: "replay" }, { type: "next" }] as const;
  const a = clicks.reduce(reduce, START);
  const b = clicks.reduce(reduce, START);
  assert.deepEqual(a, b);
});

test("Knowledge after Connect is the step itself, and later it only opens and closes", () => {
  const connect = reduce(START, { type: "go", state: STATES.indexOf("connect") });
  const opened = reduce(connect, { type: "toggleKnowledge" });
  assert.equal(STATES[opened.state], "knowledge");
  assert.equal(opened.knowledge, true);
  const closed = reduce(opened, { type: "toggleKnowledge" });
  assert.equal(closed.state, opened.state);
  assert.equal(closed.knowledge, false);
});

test("cues and progress: earlier states show at their end, later ones are hidden", () => {
  assert.equal(cueAt(3, 0, 1, 5000), "past");
  assert.equal(cueAt(1, 0, 3, 0), "hidden");
  assert.equal(cueAt(2, 999, 2, 1000), "hidden");
  assert.equal(cueAt(2, 1000, 2, 1000), "live");
  assert.equal(progressAt(2, 1500, 2, 1000, 1000), 0.5);
  assert.equal(progressAt(4, 0, 2, 1000, 1000), 1);
});

test("deep links name a state or give its number", () => {
  assert.equal(stateFromSearch("?state=knowledge"), STATES.indexOf("knowledge"));
  assert.equal(stateFromSearch("?state=2"), 2);
  assert.equal(stateFromSearch("?state=99"), LAST);
  assert.equal(stateFromSearch(""), 0);
});
