import assert from "node:assert/strict";
import { test } from "node:test";
import { graphSlug, takeChatActions } from "./take-actions";

test("a thread tag opens, and a closed tag names the thread", () => {
  const taken = takeChatActions(`Side task.

<blackboard-thread topic="Envelope fit">
Check the residual.
</blackboard-thread>

<blackboard-thread id="envelope" status="closed">
The fit holds.
</blackboard-thread>`);
  assert.equal(taken.text, "Side task.");
  assert.deepEqual(taken.threads.open, [{ topic: "Envelope fit", opening: "Check the residual." }]);
  assert.deepEqual(taken.threads.close, [{ id: "envelope", summary: "The fit holds." }]);
  assert.equal(taken.text.includes("<blackboard"), false);
});

test("a graph tag keeps the name, the about line, and one row per line", () => {
  const taken = takeChatActions(`<blackboard-graph name="Reading list" about="Papers on the fit">
Envelope | https://example.com/fit | The residual is small
Note only | no link here
</blackboard-graph>`);
  assert.equal(taken.text, "");
  assert.equal(taken.graphs[0]?.name, "reading-list");
  assert.equal(taken.graphs[0]?.about, "Papers on the fit");
  assert.deepEqual(taken.graphs[0]?.rows, [
    { title: "Envelope", url: "https://example.com/fit", note: "The residual is small" },
    { title: "Note only", url: "", note: "no link here" },
  ]);
  assert.equal(graphSlug("../secret"), "secret");
  assert.equal(graphSlug(".."), undefined);
});
