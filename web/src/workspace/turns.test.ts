import assert from "node:assert/strict";
import { test } from "node:test";
import type { TraceEvent } from "@lilac/core/protocol";
import { currentWork, diffCounts, pendingApprovals, turnsFrom } from "./turns";

test("the reply is the message, and tools, edits, approvals, and cost are steps", () => {
  const trace: TraceEvent[] = [
    { seq: 0, time: 0, agent: "echo", kind: "prompt", text: "fit the oscillator" },
    {
      seq: 1,
      time: 0,
      agent: "echo",
      kind: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Best " } },
    },
    {
      seq: 2,
      time: 0,
      agent: "echo",
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "t1",
        title: "Run fit",
        status: "in_progress",
        rawInput: { command: "python fit.py" },
      },
    },
    {
      seq: 3,
      time: 0,
      agent: "echo",
      kind: "update",
      update: { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "in_progress" },
    },
    {
      seq: 4,
      time: 0,
      agent: "echo",
      kind: "update",
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "t1",
        status: "completed",
        content: [{ type: "diff", path: "notes/finding.md", newText: "gamma = 0.2\n" }],
      },
    },
    { seq: 5, time: 0, agent: "echo", kind: "permission", id: "p1", title: "write notes/finding.md" },
    { seq: 6, time: 0, agent: "echo", kind: "decision", id: "p1", allow: true },
    {
      seq: 7,
      time: 0,
      agent: "echo",
      kind: "update",
      update: {
        sessionUpdate: "usage_update",
        used: 10,
        size: 100,
        cost: { amount: 0.0123, currency: "USD" },
      },
    },
    {
      seq: 8,
      time: 0,
      agent: "echo",
      kind: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "fit." } },
    },
    { seq: 9, time: 0, agent: "echo", kind: "stop", stopReason: "end_turn" },
  ];

  const [turn] = turnsFrom(trace);
  assert.equal(turn?.reply, "Best fit.");
  assert.equal(turn?.pending, false);
  assert.deepEqual(
    turn?.steps.map((step) => step.kind),
    ["tool", "edit", "approval", "cost"],
  );
  assert.equal(turn?.steps[0]?.text, "Run fit: python fit.py (completed)");
  assert.equal(turn?.steps[1]?.text, "Edit notes/finding.md\ngamma = 0.2");
  assert.equal(turn?.steps[2]?.text, "Approved: write notes/finding.md");
  assert.equal(turn?.steps[3]?.text, "Cost 0.0123 USD");
  assert.equal(turn?.steps[1]?.path, "notes/finding.md");
  assert.equal(turn?.steps[1]?.added, 1);
  assert.equal(turn?.steps[1]?.removed, 0);
  assert.deepEqual(
    turn?.blocks.map((block) => block.kind),
    ["text", "step", "step", "step", "step", "text"],
  );
  assert.equal(pendingApprovals(trace).length, 0);
});

test("a thought stays one row, and a changed line counts as added and removed", () => {
  const [turn] = turnsFrom([
    { seq: 0, time: 0, agent: "opencode", kind: "prompt", text: "check the note" },
    {
      seq: 1,
      time: 0,
      agent: "opencode",
      kind: "update",
      update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "The PDF is newer." } },
    },
    {
      seq: 2,
      time: 0,
      agent: "opencode",
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "t1",
        title: "Think",
        kind: "think",
        status: "completed",
      },
    },
  ]);
  assert.equal(turn?.steps[0]?.kind, "thought");
  assert.equal(turn?.steps[0]?.body, "The PDF is newer.");
  assert.equal(turn?.steps[1]?.kind, "thought");
  assert.deepEqual(diffCounts("a\nb\n", "a\nc\n"), { added: 1, removed: 1 });
  assert.deepEqual(diffCounts(null, "gamma = 0.2\n"), { added: 1, removed: 0 });
});

test("an open approval stays out of the steps until it is answered", () => {
  const trace: TraceEvent[] = [
    { seq: 0, time: 0, agent: "echo", kind: "prompt", text: "go" },
    { seq: 1, time: 0, agent: "echo", kind: "permission", id: "p1", title: "run python" },
  ];
  assert.equal(turnsFrom(trace)[0]?.steps.length, 0);
  assert.equal(pendingApprovals(trace)[0]?.title, "run python");
  assert.equal(currentWork("echo", turnsFrom(trace)).working, true);
});

test("a finished turn reads as idle", () => {
  const turns = turnsFrom([
    { seq: 0, time: 0, agent: "echo", kind: "prompt", text: "hello" },
    { seq: 1, time: 0, agent: "echo", kind: "stop", stopReason: "end_turn" },
  ]);
  assert.deepEqual(currentWork("echo", turns), { working: false, text: "Idle" });
  assert.deepEqual(currentWork("claude", turns), { working: false, text: "Idle" });
});

test("the skills a session started with show as one step", () => {
  const [turn] = turnsFrom([
    { seq: 0, time: 0, agent: "echo", kind: "prompt", text: "go" },
    { seq: 1, time: 0, agent: "echo", kind: "skills", names: ["lilac-research", "sympy"] },
  ]);
  assert.deepEqual(
    turn?.steps.map((step) => step.text),
    ["Skills: lilac-research, sympy"],
  );
});

test("a turn carries the model the harness reported, with no roster model needed", () => {
  const trace: TraceEvent[] = [
    { seq: 0, time: 0, agent: "Lead", kind: "prompt", text: "hey" },
    { seq: 1, time: 0, agent: "Lead", kind: "model", model: "gpt-5.5", effort: "high" },
  ];
  const [turn] = turnsFrom(trace);
  assert.equal(turn?.model, "gpt-5.5");
  assert.equal(turn?.effort, "high");
});
