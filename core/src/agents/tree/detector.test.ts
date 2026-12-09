import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { claudeCode } from "./claude.js";
import { codex } from "./codex.js";
import { type AgentRunEvent, SubagentDetector } from "./detector.js";
import { openCode } from "./opencode.js";

const adapters = [claudeCode, codex, openCode];

async function fixture(name: string) {
  return JSON.parse(
    await readFile(new URL(`fixtures/${name}.json`, import.meta.url), "utf8"),
  ) as SessionUpdate[];
}

function replay(updates: SessionUpdate[]): AgentRunEvent[] {
  const detector = new SubagentDetector(adapters);
  return updates.flatMap((update) => detector.detect(update));
}

test("Claude Code's Task tool is a subagent, and its child calls stay on that node", async () => {
  const events = replay(await fixture("claude-task"));
  assert.deepEqual(
    events.map((event) => event.kind),
    ["started", "started", "activity", "activity", "finished"],
  );
  assert.deepEqual(events[1], {
    kind: "started",
    id: "toolu_task",
    parent: undefined,
    type: "Explore",
    description: "Survey the repo",
    prompt: "List the files in the project root.",
  });
  assert.deepEqual(events[2], {
    kind: "activity",
    id: "toolu_task",
    text: "Read README.md",
    tool: { id: "toolu_read", title: "Read README.md", kind: "read", status: "in_progress" },
  });
  assert.deepEqual(events[3], { kind: "activity", id: "toolu_task", text: "Three files." });
  assert.deepEqual(events[4], { kind: "finished", id: "toolu_task", status: "done", result: "Three files." });
});

test("a nested Task call hangs under the subagent that spawned it", () => {
  const detector = new SubagentDetector(adapters);
  const events = detector.detect({
    sessionUpdate: "tool_call",
    toolCallId: "toolu_child",
    title: "Dig in",
    kind: "think",
    status: "in_progress",
    rawInput: { subagent_type: "general-purpose", description: "Dig in", prompt: "Read the tests." },
    _meta: { claudeCode: { toolName: "Agent", parentToolUseId: "toolu_task" } },
  });
  assert.deepEqual(events, [
    {
      kind: "started",
      id: "toolu_child",
      parent: "toolu_task",
      type: "general-purpose",
      description: "Dig in",
      prompt: "Read the tests.",
    },
  ]);
});

test("a failed Task call ends the subagent as failed", () => {
  const detector = new SubagentDetector(adapters);
  detector.detect({
    sessionUpdate: "tool_call",
    toolCallId: "toolu_task",
    title: "Task",
    kind: "think",
    status: "pending",
    _meta: { claudeCode: { toolName: "Task" } },
  });
  const events = detector.detect({
    sessionUpdate: "tool_call_update",
    toolCallId: "toolu_task",
    status: "failed",
    content: [{ type: "content", content: { type: "text", text: "Permission denied." } }],
    _meta: { claudeCode: { toolName: "Task" } },
  });
  assert.deepEqual(events, [
    { kind: "finished", id: "toolu_task", status: "failed", result: "Permission denied." },
  ]);
});

test("OpenCode's task tool is a subagent with no child stream, and the report is unwrapped", async () => {
  const events = replay(await fixture("opencode-task"));
  assert.deepEqual(events[1], {
    kind: "started",
    id: "call_task1",
    parent: undefined,
    type: "general",
    description: "Survey the repo",
    prompt: "List the files in the project root.",
  });
  assert.deepEqual(events.at(-1), { kind: "finished", id: "call_task1", status: "done", result: "all done" });
});

test("a Codex spawnAgent call is a subagent that finishes with its tool call", async () => {
  const events = replay(await fixture("codex-spawn"));
  assert.deepEqual(
    events.map((event) => event.kind),
    ["started", "started", "finished"],
  );
  assert.deepEqual(events[0], { kind: "started", id: "call_spawn1", parent: undefined, prompt: "Say hi." });
  assert.equal(events[2]?.kind === "finished" && events[2].status, "done");
});
