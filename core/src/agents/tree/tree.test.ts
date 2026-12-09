import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { Orchestrator } from "../../orchestrator.js";
import { openProject } from "../../project.js";
import type { AgentNode } from "../../protocol.js";
import { Trace } from "../../trace.js";
import { AgentTree, TREE_FILE } from "./tree.js";

async function tempDir() {
  return realpath(await mkdtemp(path.join(tmpdir(), "lilac-tree-")));
}

async function open(root: string, trace = new Trace()) {
  const seen: AgentNode[][] = [];
  const tree = await AgentTree.open(root, trace, (nodes) => seen.push(nodes));
  return { trace, tree, seen };
}

const claudeTask = (id: string, status: "pending" | "completed" | "failed") =>
  ({
    sessionUpdate: status === "pending" ? "tool_call" : "tool_call_update",
    toolCallId: id,
    title: "Survey",
    kind: "think",
    status,
    rawInput: { subagent_type: "Explore", description: "Survey", prompt: "Look." },
    ...(status !== "pending"
      ? { content: [{ type: "content", content: { type: "text", text: "Found it." } }] }
      : {}),
    _meta: { claudeCode: { toolName: "Task" } },
  }) as SessionUpdate;

test("a turn, its subagent, and a delegation persist as one tree", async () => {
  const dir = await tempDir();
  try {
    const { trace, tree } = await open(dir);
    trace.record({ agent: "lead", kind: "prompt", text: "Survey the repo." });
    trace.record({ agent: "lead", kind: "update", update: claudeTask("toolu_task", "pending") });
    trace.record({
      agent: "lead",
      kind: "update",
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "toolu_read",
        title: "Read README.md",
        kind: "read",
        status: "completed",
        _meta: { claudeCode: { toolName: "Read", parentToolUseId: "toolu_task" } },
      },
    });
    trace.record({ agent: "lead", kind: "update", update: claudeTask("toolu_task", "completed") });
    trace.record({ agent: "lead", kind: "delegate", to: "helper", task: "Check the number." });
    trace.record({ agent: "helper", kind: "prompt", text: "Check the number." });
    trace.record({ agent: "helper", kind: "stop", stopReason: "end_turn" });
    trace.record({ agent: "lead", kind: "stop", stopReason: "end_turn" });
    await tree.flush();

    const lead = tree.list().find((node) => node.kind === "turn" && node.agent === "lead");
    const sub = tree.list().find((node) => node.kind === "subagent");
    const helper = tree.list().find((node) => node.agent === "helper");
    assert.ok(lead && sub && helper);
    assert.equal(sub.parent, lead.id);
    assert.equal(sub.type, "Explore");
    assert.equal(sub.status, "done");
    assert.equal(sub.result, "Found it.");
    assert.deepEqual(sub.tools, [
      { id: "toolu_read", title: "Read README.md", kind: "read", status: "completed" },
    ]);
    assert.equal(helper.parent, lead.id);
    assert.equal(helper.status, "done");
    assert.ok(sub.endedAt && sub.endedAt >= sub.startedAt);

    const again = await AgentTree.open(dir, new Trace(), () => {});
    assert.equal(again.list().find((node) => node.kind === "subagent")?.status, "done");
    assert.equal(again.list().length, 3);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("a node still running when the core stopped is reopened as failed", async () => {
  const dir = await tempDir();
  try {
    const running: AgentNode = {
      id: "turn-1",
      parent: null,
      agent: "claude",
      kind: "turn",
      type: "claude",
      description: "Survey",
      prompt: "Survey",
      status: "running",
      activity: "Read README.md",
      startedAt: 1,
      tools: [],
    };
    const file = path.join(dir, TREE_FILE);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify([running]));
    const tree = await AgentTree.open(dir, new Trace(), () => {});
    const node = tree.list()[0];
    assert.equal(node?.status, "failed");
    assert.equal(node?.result, "interrupted: the core stopped");
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("echo streams a scripted subagent through the same path as Claude Code", {
  timeout: 30_000,
}, async () => {
  const dir = await tempDir();
  const trace = new Trace();
  let orchestrator: Orchestrator | undefined;
  try {
    await writeFile(path.join(dir, "lilac.toml"), "");
    const project = await openProject(dir);
    const tree = await AgentTree.open(dir, trace, () => {});
    orchestrator = new Orchestrator(project, trace);
    await orchestrator.route(
      'task {"subagent_type":"Explore","description":"Look around","prompt":"List the files."}',
    );
    await tree.flush();
    const root = tree.list().find((node) => node.kind === "turn");
    const sub = tree.list().find((node) => node.kind === "subagent");
    assert.ok(root && sub);
    assert.equal(sub.parent, root.id);
    assert.equal(sub.type, "Explore");
    assert.equal(sub.description, "Look around");
    assert.equal(sub.prompt, "List the files.");
    assert.equal(sub.status, "done");
    assert.equal(sub.result, "Found three files.");
    assert.equal(sub.tools[0]?.title, "Read README");
    assert.equal(sub.activity, "Found three files.");
    assert.equal(root.status, "done");
    assert.equal(root.activity, "Done.");
    const saved = JSON.parse(await readFile(path.join(dir, TREE_FILE), "utf8")) as AgentNode[];
    assert.equal(saved.length, 2);
    project.close();
  } finally {
    await orchestrator?.close();
    await rm(dir, { recursive: true });
  }
});
