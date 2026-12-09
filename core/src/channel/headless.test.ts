import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type {
  ChannelEvent,
  ChannelMessage,
  InboundAttachment,
  RosterMember,
  TraceEvent,
} from "../protocol.js";
import { HOP_CAP } from "../protocol.js";
import type { CoreClient } from "../rpc-client.js";
import { colorByName, formatEvent, formatMessage, paintMentions } from "./format.js";
import {
  assertSameCoreProject,
  type ChannelPort,
  chatRun,
  coreSpawnSpec,
  streamChannel,
  withTimeout,
} from "./headless.js";
import { attachHeadlessPolicy } from "./headless-policy.js";

const ESC = String.fromCharCode(27);

function stripAnsi(text: string) {
  return text
    .split(ESC)
    .map((part, index) => (index === 0 ? part : part.replace(/^\[[0-9;]*m/, "")))
    .join("");
}

const roster: RosterMember[] = [
  { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#e6e6e6", coordinator: true },
  { name: "Theory", role: "Theory", harness: "codex", color: "#8eb4d4", coordinator: false },
];

/** Scripted channel for tests: no WebSocket, no core process. */
function fakeChannel(script: {
  onSend?: (text: string, attachments?: InboundAttachment[]) => ChannelEvent[];
  roster?: RosterMember[];
  history?: ChannelMessage[];
}) {
  const listeners = new Set<(event: ChannelEvent) => void>();
  const messages = [...(script.history ?? [])];
  let releaseSettle = () => {};
  let settled: Promise<void> = Promise.resolve();

  const port: ChannelPort = {
    roster: async () => script.roster ?? roster,
    history: async () => messages.map((message) => ({ ...message })),
    send: async (text, attachments) => {
      const id = `u${messages.length}`;
      const user: ChannelMessage = {
        id,
        from: "user",
        to: "Lead",
        kind: "say",
        text,
        time: 0,
      };
      messages.push(user);
      settled = new Promise<void>((resolve) => {
        releaseSettle = resolve;
      });
      for (const event of [
        { kind: "message" as const, message: user },
        ...(script.onSend?.(text, attachments) ?? []),
      ])
        for (const listener of listeners) listener(event);
      releaseSettle();
      return { id, files: [] };
    },
    settled: () => settled,
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {},
  };

  return { port, messages };
}

test("line-start @mentions are tinted with the member color", () => {
  const colors = colorByName(roster);
  const painted = paintMentions("@Theory check this\nplain @Theory ignored", colors);
  const theoryColor = colors.get("Theory") ?? "";
  assert.ok(painted.includes(`${theoryColor}@Theory`) && painted.includes("check this"));
  assert.match(painted, /plain @Theory ignored/);
  const lower = paintMentions("@theory check", colors);
  assert.ok(lower.includes(`${theoryColor}@theory`));
});

test("formatMessage labels tasks and paints mentions", () => {
  const line = formatMessage(
    {
      id: "1",
      from: "Lead",
      to: "Theory",
      kind: "task",
      text: "@Theory\nrun the sim",
      doneWhen: "plot is saved",
      time: 0,
    },
    roster,
  );
  const text = stripAnsi(line);
  assert.match(text, /● Lead/);
  assert.match(text, /to @Theory/);
  assert.match(text, /run the sim/);
  assert.match(text, /done when plot is saved/);
  assert.match(text, /@Theory/);
});

test("streamChannel prints history then live queue and hop notices", async () => {
  const { port } = fakeChannel({
    history: [
      {
        id: "h1",
        from: "Lead",
        to: "user",
        kind: "say",
        text: "hello",
        time: 0,
      },
    ],
    onSend: () => [
      { kind: "queue", agent: "Lead", waiting: 1 },
      {
        kind: "message",
        message: { id: "a1", from: "Lead", to: "user", kind: "say", text: "done", time: 1 },
      },
      { kind: "hop", hops: 3, cap: HOP_CAP, waiting: false },
    ],
  });

  const lines: string[] = [];
  const stop = await streamChannel(port, (line) => lines.push(line));
  await port.send("go");
  stop();

  const shown = lines.map(stripAnsi);
  assert.match(shown[0] ?? "", /● Lead/);
  assert.match(shown[0] ?? "", /hello/);
  assert.match(shown[1] ?? "", /> go/);
  assert.match(shown[2] ?? "", /Queued for @Lead/);
  assert.match(shown[3] ?? "", /● Lead/);
  assert.match(shown[3] ?? "", /done/);
  assert.match(shown[4] ?? "", /hop 3\/12/);
});

test("chatRun sends the task and waits for the channel to settle", async () => {
  const { port } = fakeChannel({
    onSend: (text) => [
      {
        kind: "message",
        message: { id: "r1", from: "Lead", to: "user", kind: "say", text: `echo: ${text}`, time: 1 },
      },
    ],
  });

  const lines: string[] = [];
  await chatRun(port, "optimize gamma", { write: (chunk) => lines.push(chunk) });

  assert.match(lines.join("\n"), /echo: optimize gamma/);
});

test("chatRun sends --attach files with the task", async () => {
  let seen: InboundAttachment[] | undefined;
  const { port } = fakeChannel({
    onSend: (_text, attachments) => {
      seen = attachments;
      return [
        {
          kind: "message",
          message: { id: "r1", from: "Lead", to: "user", kind: "say", text: "ok", time: 1 },
        },
      ];
    },
  });
  await chatRun(port, "look", { write: () => {} }, undefined, [{ kind: "path", path: "/tmp/a.pdf" }]);
  assert.deepEqual(seen, [{ kind: "path", path: "/tmp/a.pdf" }]);
});

test("attachHeadlessPolicy denies pending and live permission prompts", async () => {
  const lines: string[] = [];
  const trace: TraceEvent[] = [
    { seq: 1, time: 0, agent: "Lead", kind: "permission", id: "p1", title: "run python" },
  ];
  const calls: Array<{ method: string; params: unknown }> = [];
  const client: CoreClient = {
    call: async (method, params) => {
      calls.push({ method, params });
      if (method === "trace/list") return trace;
      return null;
    },
    on: () => () => {},
    close: () => {},
  };

  await attachHeadlessPolicy(client, "deny", { write: (line) => lines.push(line) });

  assert.match(lines.join("\n"), /denies prompts the permission policy still asks about/);
  assert.match(lines.join("\n"), /permission denied: \[Lead\] run python/);
  assert.deepEqual(calls[0], {
    method: "permissions/set",
    params: { mode: "ask", level: "default", persist: false },
  });
  assert.deepEqual(calls.at(-1), { method: "permission/respond", params: { id: "p1", allow: false } });
});

function activeTimeoutCount() {
  return process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;
}

test("spawnCore points at the core package, not at channel/", () => {
  const spec = coreSpawnSpec();
  const root = fileURLToPath(new URL("../..", import.meta.url));
  assert.equal(path.resolve(spec.cwd), path.resolve(root));
  assert.equal(existsSync(spec.args[0]), true);
  assert.equal(existsSync(path.join(spec.cwd, "node_modules", ".bin", "tsx")), true);
});

test("lilac run refuses a core that has a different project open", () => {
  assert.throws(
    () => assertSameCoreProject("/desktop/proj", "/other/proj"),
    /already running for \/desktop\/proj/,
  );
  assert.doesNotThrow(() => assertSameCoreProject("/same/proj", "/same/proj"));
});

test("withTimeout clears its timer when work finishes first", async () => {
  const before = activeTimeoutCount();
  await withTimeout(Promise.resolve(), 60_000, "late");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(activeTimeoutCount(), before);
});

test("a waiting hop line does not repeat the engine's waiting notice", () => {
  const line = formatEvent({ kind: "hop", hops: 12, cap: 12, waiting: true }, roster);
  assert.equal(line.includes("waiting for you"), false);
  assert.match(line, /hop 12\/12/);
});

test("chatRun fails when the channel stops on an error or the hop cap", async () => {
  const { port } = fakeChannel({
    onSend: () => [
      { kind: "hop", hops: HOP_CAP, cap: HOP_CAP, waiting: true },
      {
        kind: "message",
        message: { id: "n1", from: "channel", to: "user", kind: "notice", text: "waiting for you", time: 1 },
      },
    ],
  });
  await assert.rejects(() => chatRun(port, "go", { write: () => {} }), /waiting for you/);

  const crashed = fakeChannel({
    onSend: () => [
      {
        kind: "message",
        message: { id: "e1", from: "channel", to: "user", kind: "notice", text: "adapter down", time: 1 },
      },
    ],
  });
  await assert.rejects(() => chatRun(crashed.port, "go", { write: () => {} }), /adapter down/);
});

test("chatRun rejects when settled exceeds the timeout", async () => {
  const port: ChannelPort = {
    roster: async () => roster,
    history: async () => [],
    send: async () => ({ id: "1", files: [] }),
    settled: () => new Promise(() => {}),
    onEvent: () => () => {},
    close: () => {},
  };

  await assert.rejects(() => chatRun(port, "wait", { write: () => {} }, 80), /Timed out after 80ms/);
});

test("chatRun stops the agents still working when it times out", async () => {
  const stopped: Array<{ agent: string; reason: string }> = [];
  const port: ChannelPort = {
    roster: async () => roster,
    history: async () => [],
    send: async () => ({ id: "1", files: [] }),
    settled: () => new Promise(() => {}),
    now: async () => [
      {
        agent: "Lead",
        startedAt: 0,
        phaseAt: 0,
        task: "wait",
        phase: { kind: "thinking" },
        tools: [],
        files: [],
        subagents: [],
      },
    ],
    interrupt: async (agent, reason) => {
      stopped.push({ agent, reason });
    },
    onEvent: () => () => {},
    close: () => {},
  };
  await assert.rejects(() => chatRun(port, "wait", { write: () => {} }, 40), /Timed out after 40ms/);
  assert.deepEqual(stopped, [{ agent: "Lead", reason: "timeout" }]);
});
