import assert from "node:assert/strict";
import { test } from "node:test";
import type { TraceEvent } from "../protocol.js";
import { Trace } from "../trace.js";
import { activityLine, activityStatusText, foldActivity, watchActivity } from "./activity.js";

test("a prompt with no tool yet reads as thinking, and a finished turn is absent", () => {
  const open = foldActivity([{ seq: 0, time: 1_000, agent: "echo", kind: "prompt", text: "read the paper" }]);
  assert.equal(activityLine(open[0], 1_000), "Thinking…  ·  0s");
  assert.equal(open[0]?.task, "read the paper");
  const done = foldActivity([
    { seq: 0, time: 1_000, agent: "echo", kind: "prompt", text: "read the paper" },
    { seq: 1, time: 2_000, agent: "echo", kind: "stop", stopReason: "end_turn" },
  ]);
  assert.deepEqual(done, []);
  assert.equal(activityStatusText(done, 2_000), "");
});

test("a read and a shell command phrase the file and the command, with cost and tokens", () => {
  const [activity] = foldActivity([
    { seq: 0, time: 1_000, agent: "echo", kind: "prompt", text: "check the fit" },
    {
      seq: 1,
      time: 4_000,
      agent: "echo",
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "read-1",
        title: "Read",
        kind: "read",
        status: "in_progress",
        rawInput: { file_path: "papers/paper.pdf" },
      },
    },
    {
      seq: 2,
      time: 5_000,
      agent: "echo",
      kind: "update",
      update: {
        sessionUpdate: "usage_update",
        used: 1234,
        size: 8000,
        cost: { amount: 0.0123, currency: "USD" },
      },
    },
  ]);
  assert.ok(activity);
  assert.equal(activityLine(activity, 7_000), "Reading paper.pdf…  ·  3s  ·  $0.0123  ·  1,234 tok");
  assert.deepEqual(activity.files, ["papers/paper.pdf"]);

  const [ran] = foldActivity([
    { seq: 0, time: 0, agent: "echo", kind: "prompt", text: "test" },
    {
      seq: 1,
      time: 0,
      agent: "echo",
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "bash-1",
        title: "Bash",
        name: "Bash",
        status: "in_progress",
        rawInput: { command: "pytest -q" },
      },
    },
  ]);
  assert.equal(ran && activityLine(ran, 4_000), "Running: pytest -q  ·  4s");
});

test("an open approval replaces the tool line until it is answered", () => {
  const trace: TraceEvent[] = [
    { seq: 0, time: 1_000, agent: "echo", kind: "prompt", text: "edit the note" },
    {
      seq: 1,
      time: 2_000,
      agent: "echo",
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "edit-1",
        title: "Edit",
        kind: "edit",
        status: "in_progress",
        rawInput: { file_path: "notes/finding.md" },
        content: [{ type: "diff", path: "notes/finding.md", oldText: "a\n", newText: "b\n" }],
      },
    },
    { seq: 2, time: 5_000, agent: "echo", kind: "permission", id: "p1", title: "write notes/finding.md" },
  ];
  const waiting = foldActivity(trace)[0];
  assert.equal(
    waiting && activityLine(waiting, 8_000),
    "Waiting for approval: write notes/finding.md  ·  3s",
  );
  const answered = foldActivity([
    ...trace,
    { seq: 3, time: 9_000, agent: "echo", kind: "decision", id: "p1", allow: true },
  ])[0];
  assert.equal(answered && activityLine(answered, 9_000), "Editing finding.md…  ·  0s");
  assert.deepEqual(answered?.files, ["notes/finding.md"]);
});

test("a caller waits on a delegated agent until that turn ends", () => {
  const trace: TraceEvent[] = [
    { seq: 0, time: 1_000, agent: "lead", kind: "prompt", text: "ask theory" },
    { seq: 1, time: 2_000, agent: "lead", kind: "delegate", to: "theory", task: "derive it" },
    { seq: 2, time: 2_000, agent: "theory", kind: "prompt", text: "derive it" },
  ];
  const working = foldActivity(trace);
  assert.deepEqual(
    working.map((activity) => activityLine(activity, 5_000)),
    ["Waiting on @theory  ·  3s", "Thinking…  ·  3s"],
  );
  const after = foldActivity([
    ...trace,
    { seq: 3, time: 8_000, agent: "theory", kind: "stop", stopReason: "end_turn" },
  ]);
  assert.equal(after.length, 1);
  assert.equal(after[0] && activityLine(after[0], 8_000), "Thinking…  ·  0s");
  assert.equal(after[0]?.agent, "lead");
});

test("a spawned helper is a wait on the parent, and a later reply is responding", () => {
  const [activity] = foldActivity([
    { seq: 0, time: 0, agent: "claude", kind: "prompt", text: "survey the repo" },
    {
      seq: 1,
      time: 1_000,
      agent: "claude",
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "toolu_task",
        title: "Survey the repo",
        kind: "think",
        status: "in_progress",
        rawInput: { subagent_type: "Explore", description: "Survey the repo", prompt: "List files." },
        _meta: { claudeCode: { toolName: "Task" } },
      },
    },
  ]);
  assert.equal(activity && activityLine(activity, 4_000), "Waiting on Explore  ·  3s");
  assert.equal(activity?.subagents[0]?.type, "Explore");
  assert.equal(activity?.subagents[0]?.description, "Survey the repo");
  assert.equal(activity?.subagents[0]?.status, "running");

  const [speaking] = foldActivity([
    { seq: 0, time: 0, agent: "echo", kind: "prompt", text: "hi" },
    {
      seq: 1,
      time: 1_000,
      agent: "echo",
      kind: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } },
    },
  ]);
  assert.equal(speaking && activityLine(speaking, 1_000), "Responding…  ·  0s");

  const [dreaming] = foldActivity([
    { seq: 0, time: 0, agent: "theory", kind: "prompt", text: "Dream: pruning context" },
    {
      seq: 1,
      time: 1_000,
      agent: "theory",
      kind: "update",
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Memory" } },
    },
  ]);
  assert.equal(dreaming && activityLine(dreaming, 16_000), "Dreaming…  ·  16s");
});

test("the board publishes the working set and goes quiet when the turn ends", () => {
  const trace = new Trace();
  const seen: string[][] = [];
  const board = watchActivity(trace, (activities) => {
    seen.push(activities.map((activity) => activityLine(activity, activity.phaseAt)));
  });
  trace.record({ agent: "echo", kind: "prompt", text: "hi" });
  assert.deepEqual(seen.at(-1), ["Thinking…  ·  0s"]);
  assert.equal(board.list()[0]?.agent, "echo");
  trace.record({ agent: "echo", kind: "stop", stopReason: "end_turn" });
  assert.deepEqual(seen.at(-1), []);
  assert.deepEqual(board.list(), []);
  assert.equal(activityStatusText(board.list(), 0), "");
});
