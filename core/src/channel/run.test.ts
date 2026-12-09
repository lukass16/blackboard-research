import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { RosterMember } from "../protocol.js";
import { Trace } from "../trace.js";
import { channelSessionMeta, openChannelSessions } from "./run.js";
import { openTranscripts } from "./transcripts.js";

const theory: RosterMember = {
  name: "Theory",
  role: "Theory",
  harness: "codex",
  color: "#fff",
  coordinator: false,
};

const lead: RosterMember = {
  name: "Lead",
  role: "Coordinator",
  harness: "claude-code",
  color: "#fff",
  coordinator: true,
};

test("channel session meta appends the rules and keeps the lab budget", () => {
  assert.deepEqual(channelSessionMeta({ claudeCode: { options: { maxBudgetUsd: 2 } } }, "Be brief.\n"), {
    claudeCode: { options: { maxBudgetUsd: 2 } },
    systemPrompt: { append: "Be brief." },
  });
  assert.equal(channelSessionMeta(undefined, "  "), undefined);
});

test("a failed prompt is dropped, and the next turn is a new session that still has the rules", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-run-"));
  const meta = path.join(dir, "meta.json");
  const sessions = path.join(dir, "sessions");
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: { LILAC_ECHO_META: meta, LILAC_ECHO_SESSIONS: sessions },
    readRules: async () => "Be brief.",
    sessionMeta: { claudeCode: { options: { maxBudgetUsd: 2 } } },
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    await assert.rejects(() => channel.run({ member: lead, prompt: "! exit 1", cwd: dir }));
    const reply = await channel.run({ member: lead, prompt: "hello", cwd: dir });
    assert.equal(reply, "hello");
    const sent = JSON.parse(await readFile(meta, "utf8")) as {
      systemPrompt: { append: string };
      claudeCode: { options: { maxBudgetUsd: number } };
    };
    assert.equal(sent.systemPrompt.append, "Be brief.");
    assert.equal(sent.claudeCode.options.maxBudgetUsd, 2);
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 2);
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a refused worker tool is reported as blocked, and the narration is not the report", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-run-"));
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: {},
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "selected", optionId: "reject" }),
  });
  try {
    const blocked = await channel.run({
      member: theory,
      prompt: "permit mkdir -p research\nI created research.",
      cwd: dir,
    });
    assert.equal(blocked, "blocked: mkdir -p research refused");
    const again = await channel.run({
      member: theory,
      prompt: "permit rm notes\nI removed it.",
      cwd: dir,
    });
    assert.equal(again, "blocked: rm notes refused");
    const kept = await channel.run({
      member: lead,
      prompt: "permit mkdir -p research\nI created research.",
      cwd: dir,
    });
    assert.equal(kept, "I created research.");
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("an allowed tool keeps the worker's reply", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-run-"));
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: {},
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "selected", optionId: "allow" }),
  });
  try {
    const reply = await channel.run({
      member: theory,
      prompt: "permit mkdir -p research\nI created research.",
      cwd: dir,
    });
    assert.equal(reply, "I created research.");
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("opening the channel's sessions starts nothing: no process, no login probe, until a member's first turn", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-run-"));
  const sessions = path.join(dir, "sessions");
  const started = { probes: 0, tools: 0 };
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: { LILAC_ECHO_SESSIONS: sessions },
    planLogins: async () => {
      started.probes += 1;
      return [];
    },
    mcpServers: () => {
      started.tools += 1;
      return [];
    },
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    // Several members exist on the roster, but none has a session yet.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(await readFile(sessions, "utf8").catch(() => ""), "");
    assert.deepEqual(started, { probes: 0, tools: 0 });

    await channel.run({ member: lead, prompt: "hello", cwd: dir });
    assert.equal((await readFile(sessions, "utf8")).trim().split("\n").length, 1);
    assert.equal(started.tools, 1);
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a thread runs in its own session, and the session ends when the thread closes", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-run-"));
  const sessions = path.join(dir, "sessions");
  const channel = openChannelSessions({
    demo: true,
    trace: new Trace(),
    env: { LILAC_ECHO_SESSIONS: sessions },
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  const started = async () => (await readFile(sessions, "utf8")).trim().split("\n").length;
  try {
    await channel.run({ member: lead, prompt: "main", cwd: dir });
    await channel.run({ member: lead, prompt: "in thread", cwd: dir, thread: "damping" });
    assert.equal(await started(), 2);
    // The thread keeps its session between turns.
    await channel.run({ member: lead, prompt: "again", cwd: dir, thread: "damping" });
    assert.equal(await started(), 2);
    await channel.closeThread("damping");
    await channel.run({ member: lead, prompt: "main again", cwd: dir });
    assert.equal(await started(), 2);
    await channel.run({ member: lead, prompt: "new thread session", cwd: dir, thread: "damping" });
    assert.equal(await started(), 3);
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a turn saves a scrubbed transcript, including an MCP server the harness did not get", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-run-"));
  const trace = new Trace();
  const transcripts = openTranscripts(dir, {
    redact: (value) => trace.redact(value),
    env: { LILAC_DEV: "1" },
  });
  const channel = openChannelSessions({
    demo: true,
    trace,
    transcripts,
    env: { LILAC_ECHO_SESSIONS: path.join(dir, "sessions") },
    mcpServers: () => [{ type: "http", name: "papers", url: "https://example.test/mcp", headers: [] }],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  try {
    const reply = await channel.run({
      member: lead,
      prompt: "hello sk-ant-abcdefghijklmnop",
      cwd: dir,
      queuedAt: Date.now() - 20,
    });
    assert.equal(reply.startsWith("hello"), true);
    const saved = trace.events.find((event) => event.kind === "transcript");
    assert.ok(saved && saved.kind === "transcript");
    const text = await readFile(saved.file, "utf8");
    assert.equal(text.includes("sk-ant-abcdefghijklmnop"), false);
    assert.match(text, /\[redacted\]/);
    const kinds = text
      .split("\n")
      .filter(Boolean)
      .map((line) => (JSON.parse(line) as { kind: string }).kind);
    assert.ok(kinds.includes("phase"));
    assert.ok(kinds.includes("mcp"));
    assert.equal((JSON.parse(text.trim().split("\n").at(-1) ?? "{}") as { exit: string }).exit, "finished");
    const mcp = trace.events.find((event) => event.kind === "mcp");
    assert.ok(mcp && mcp.kind === "mcp" && mcp.name === "papers");
  } finally {
    await channel.close();
    await rm(dir, { recursive: true, force: true });
  }
});
