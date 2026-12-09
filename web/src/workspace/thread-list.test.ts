import assert from "node:assert/strict";
import { test } from "node:test";
import { foldThreads } from "@lilac/core/channel-threads";
import type { ChannelMessage, RosterMember } from "@lilac/core/protocol";
import { applyChannelEvent, EMPTY_CHANNEL } from "./channel";
import { threadList } from "./thread-list";

const members: RosterMember[] = [
  { name: "Lead", role: "Lead", harness: "claude-code", color: "#a89bcc", coordinator: true },
  { name: "Numerics", role: "Numerics", harness: "claude-code", color: "#8fb08f", coordinator: false },
];
const NOW = 100 * 60_000;

// One thread's lines: its open line, an optional agent word to the user, and an optional close.
function thread(id: string, topic: string, at: number, opts: { say?: boolean; close?: boolean } = {}) {
  const base = { thread: id, to: "user" } as const;
  const lines: ChannelMessage[] = [
    {
      ...base,
      id: `${id}-o`,
      from: "Lead",
      kind: "thread",
      threadStatus: "open",
      text: topic,
      audience: ["Lead", "Numerics"],
      time: at,
    },
    { ...base, id: `${id}-a`, from: "Lead", to: "Numerics", kind: "say", text: "go", time: at + 1 },
  ];
  if (opts.say)
    lines.push({ ...base, id: `${id}-s`, from: "Numerics", kind: "say", text: "done?", time: at + 2 });
  if (opts.close)
    lines.push({
      ...base,
      id: `${id}-c`,
      from: "Lead",
      kind: "thread",
      threadStatus: "closed",
      text: "ok",
      time: at + 3,
    });
  return lines;
}

const messages = [
  ...thread("damping", "Damping study", 10 * 60_000, { say: true }),
  ...thread("contact", "Contact-force check", 50 * 60_000),
  ...thread("branches", "Unpushed branches", 20 * 60_000, { close: true }),
];
const threads = foldThreads(messages);

test("open threads list active first, then idle by latest line; done threads are kept apart", () => {
  const list = threadList({ threads, members, messages, running: { damping: ["Numerics"] }, now: NOW });
  assert.deepEqual(
    list.open.map((row) => [row.id, row.status]),
    [
      ["damping", "active"],
      ["contact", "idle"],
    ],
  );
  assert.deepEqual(
    list.done.map((row) => row.id),
    ["branches"],
  );
  // Active reads `now`, and the row's hover names who. Idle says how long ago it last moved.
  assert.equal(list.open[0]?.meta, "now");
  assert.deepEqual(list.open[0]?.working, ["Numerics"]);
  assert.equal(list.open[1]?.meta, "49m");
});

test("an idle thread that ends on an agent's word to the user is waiting for you", () => {
  const list = threadList({ threads, members, messages, now: NOW });
  const waiting = Object.fromEntries(list.open.map((row) => [row.id, row.waiting]));
  assert.deepEqual(waiting, { damping: true, contact: false });
});

test("search matches the topic, the #id, and a member's name", () => {
  const ids = (query: string) => {
    const list = threadList({ threads, members, messages, query, now: NOW });
    return [...list.open, ...list.done].map((row) => row.id).sort();
  };
  assert.deepEqual(ids("contact"), ["contact"]);
  assert.deepEqual(ids("#damp"), ["damping"]);
  assert.deepEqual(ids("numerics"), ["branches", "contact", "damping"]);
  assert.deepEqual(ids("nothing"), []);
});

test("turn events track which agents run in which thread", () => {
  let state = applyChannelEvent(EMPTY_CHANNEL, {
    kind: "turn",
    agent: "Numerics",
    working: true,
    thread: "damping",
  });
  state = applyChannelEvent(state, { kind: "turn", agent: "Lead", working: true });
  assert.deepEqual(state.running, { damping: ["Numerics"], "": ["Lead"] });
  state = applyChannelEvent(state, { kind: "turn", agent: "Numerics", working: false, thread: "damping" });
  assert.deepEqual(state.running, { "": ["Lead"] });
});
