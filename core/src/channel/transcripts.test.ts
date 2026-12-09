import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { redact } from "../models/redact.js";
import { openTranscripts } from "./transcripts.js";

const root = () => mkdtempSync(path.join(tmpdir(), "lilac-transcripts-"));

function lines(file: string) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { kind: string; verdict?: string; exit?: string; timings?: unknown });
}

test("a turn records phases, a permission, an MCP server, and timings", () => {
  let clock = 1_000;
  const transcripts = openTranscripts(root(), {
    redact,
    env: {},
    now: () => clock,
  });
  transcripts.setEnabled(true);
  const turn = transcripts.begin({
    agent: "Lead",
    harness: "claude-code",
    provider: "anthropic",
    cwd: "/work",
    queuedAt: 400,
    prompt: "go",
  });
  assert.ok(turn);
  clock = 1_100;
  turn.phase("spawn");
  clock = 1_400;
  turn.phase("ready");
  clock = 1_500;
  turn.phase("prompt");
  clock = 1_700;
  turn.permission("Bash: ls", "allow");
  turn.mcp({ name: "papers", result: "skipped", reason: "HTTP is not advertised by this agent" });
  clock = 1_800;
  turn.update({
    sessionUpdate: "tool_call",
    toolCallId: "t1",
    title: "Bash",
    status: "pending",
  });
  clock = 2_200;
  turn.update({ sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed" });
  turn.end({ stopReason: "end_turn" });

  const saved = lines(turn.file);
  assert.deepEqual(
    saved.map((line) => line.kind),
    ["start", "phase", "phase", "phase", "permission", "mcp", "phase", "update", "update", "end"],
  );
  const end = saved.at(-1);
  assert.equal(end?.exit, "finished");
  assert.deepEqual(end?.timings, {
    queuedMs: 600,
    spawnMs: 300,
    firstTokenMs: 300,
    totalMs: 1_200,
    tools: [{ id: "t1", title: "Bash", status: "completed", ms: 400 }],
  });
  assert.equal(saved.find((line) => line.kind === "permission")?.verdict, "allow");
});

test("keys and env assignments never reach the file", () => {
  const transcripts = openTranscripts(root(), { redact, env: { LILAC_DEV: "1" } });
  const turn = transcripts.begin({
    agent: "Lead",
    cwd: "/work",
    queuedAt: Date.now(),
    prompt: "key sk-ant-abcdefghijklmnop and ANTHROPIC_API_KEY=sk-live-secret",
  });
  assert.ok(turn);
  turn.stderr("Authorization: Bearer sk-ant-abcdefghijklmnop\n");
  turn.end({ stopReason: "end_turn" });
  const text = readFileSync(turn.file, "utf8");
  assert.equal(text.includes("sk-ant-abcdefghijklmnop"), false);
  assert.equal(text.includes("sk-live-secret"), false);
  assert.match(text, /ANTHROPIC_API_KEY=\[redacted\]/);
});

test("a dev core saves and a release core does not, until the toggle says otherwise", () => {
  const dev = openTranscripts(root(), { redact, env: { LILAC_DEV: "1" } });
  assert.equal(dev.enabled(), true);
  assert.ok(dev.begin({ agent: "Lead", cwd: "/work", queuedAt: 0, prompt: "hi" }));

  const release = openTranscripts(root(), { redact, env: {} });
  assert.equal(release.enabled(), false);
  assert.equal(release.begin({ agent: "Lead", cwd: "/work", queuedAt: 0, prompt: "hi" }), undefined);
  release.setEnabled(true);
  assert.ok(release.begin({ agent: "Lead", cwd: "/work", queuedAt: 0, prompt: "hi" }));
});

test("old runs are deleted past the cap, and a cancelled stop can be a timeout", () => {
  const transcripts = openTranscripts(root(), { redact, env: { LILAC_DEV: "1" }, keep: 2 });
  const begin = (prompt: string) => {
    const turn = transcripts.begin({ agent: "Lead", cwd: "/work", queuedAt: 0, prompt });
    assert.ok(turn);
    return turn;
  };
  begin("one").end({ stopReason: "end_turn" });
  begin("two").end({ stopReason: "end_turn" });
  const third = begin("three");
  third.expect("timeout");
  third.end({ stopReason: "cancelled" });
  const folder = path.dirname(third.file);
  assert.equal(readdirSync(folder).filter((name) => name.endsWith(".jsonl")).length, 2);
  assert.equal(lines(third.file).at(-1)?.exit, "timeout");
});

test("the core exiting closes an open turn as stopped", () => {
  const transcripts = openTranscripts(root(), { redact, env: { LILAC_DEV: "1" } });
  const turn = transcripts.begin({ agent: "Lead", cwd: "/work", queuedAt: 0, prompt: "hi" });
  assert.ok(turn);
  transcripts.closeAll();
  assert.equal(lines(turn.file).at(-1)?.exit, "stopped");
  turn.end({ stopReason: "end_turn" });
  assert.equal(lines(turn.file).filter((line) => line.kind === "end").length, 1);
});
