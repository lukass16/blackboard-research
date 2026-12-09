import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelMessage, RosterMember } from "@lilac/core/protocol";
import {
  addressedMember,
  addressLabel,
  applyChannelEvent,
  channelRows,
  conversationLabel,
  draftTarget,
  mentionQuery,
  mergeHistory,
  queueLabel,
  taskQuery,
  threadLabel,
  threadQuery,
} from "./channel";

const hi: ChannelMessage = {
  id: "a",
  from: "user",
  to: "Lead",
  kind: "say",
  text: "hi",
  time: 1,
};

test("an @ at the start of a line is the mention being typed", () => {
  assert.deepEqual(mentionQuery("@Th", 3), { start: 0, query: "Th" });
  assert.deepEqual(mentionQuery("@", 1), { start: 0, query: "" });
  assert.deepEqual(mentionQuery("hello\n@Rev", 10), { start: 6, query: "Rev" });
  assert.deepEqual(mentionQuery("@Theory more", 7), { start: 0, query: "Theory" });
});

test("an @ after other words on the line is not a mention", () => {
  assert.equal(mentionQuery("see @Th", 8), undefined);
  assert.equal(mentionQuery("@Theory more", 8), undefined);
  assert.equal(mentionQuery("", 0), undefined);
  assert.equal(mentionQuery("Lead", 4), undefined);
});

test("a channel message is appended once", () => {
  const once = applyChannelEvent({ messages: [], queue: {} }, { kind: "message", message: hi });
  const twice = applyChannelEvent(once, { kind: "message", message: hi });
  assert.equal(twice, once);
  assert.deepEqual(once.messages, [hi]);
});

test("a queue notice clears when the agent is idle", () => {
  const queued = applyChannelEvent(
    { messages: [], queue: {} },
    { kind: "queue", agent: "Theory", waiting: 2 },
  );
  assert.equal(queued.queue.Theory, 2);
  assert.equal(queueLabel("Theory", 2), "Queued for @Theory (2 messages) until they are idle.");
  assert.equal(queueLabel("Numerics", 1), "Queued for @Numerics (1 message) until they are idle.");
  const clear = applyChannelEvent(queued, { kind: "queue", agent: "Theory", waiting: 0 });
  assert.equal(clear.queue.Theory, undefined);
});

test("a hop counter is not a banner; the engine's notice is the line", () => {
  const state = { messages: [], queue: {} };
  const counted = applyChannelEvent(state, { kind: "hop", hops: 12, cap: 12, waiting: false });
  assert.equal(counted, state);
  const stopped = applyChannelEvent(state, { kind: "hop", hops: 12, cap: 12, waiting: true });
  assert.equal(stopped, state);
  const notice: ChannelMessage = {
    id: "n",
    from: "channel",
    to: "user",
    kind: "notice",
    text: "waiting for you",
    time: 2,
  };
  const next = applyChannelEvent(state, { kind: "message", message: notice });
  assert.equal(next.messages.length, 1);
  assert.equal(next.messages[0]?.text, "waiting for you");
});

const roster: RosterMember[] = [
  { name: "Lead", role: "Coordinator", harness: "claude-code", color: "#a89bcc", coordinator: true },
  { name: "Theory", role: "Theory", harness: "codex", color: "#7f9fcf", coordinator: false },
];

function line(
  partial: Pick<ChannelMessage, "id" | "from" | "to" | "kind" | "text"> &
    Partial<Pick<ChannelMessage, "audience" | "thread" | "threadStatus">>,
): ChannelMessage {
  return { time: 1, ...partial };
}

test("the address is the to field, and a line for the user has none", () => {
  assert.equal(
    addressLabel(line({ id: "1", from: "Lead", to: "Theory", kind: "task", text: "derive it" })),
    "to @Theory",
  );
  assert.equal(
    addressLabel(line({ id: "2", from: "user", to: "Numerics", kind: "say", text: "check it" })),
    "to @Numerics",
  );
  assert.equal(
    addressLabel({
      ...line({ id: "5", from: "Lead", to: "Theory", kind: "task", text: "say hi" }),
      audience: ["Theory", "Numerics"],
    }),
    "to @Theory, @Numerics",
  );
  assert.equal(
    addressLabel(line({ id: "3", from: "Lead", to: "user", kind: "say", text: "here" })),
    undefined,
  );
  assert.equal(
    addressLabel(line({ id: "4", from: "channel", to: "user", kind: "notice", text: "waiting for you" })),
    undefined,
  );
});

test("a draft addresses the member named at the start of the first line", () => {
  const members = [{ name: "Lead" }, { name: "Theory" }];
  assert.equal(addressedMember("@Theory check this", members), "Theory");
  assert.equal(addressedMember("@theory check this", members), "Theory");
  assert.equal(addressedMember("hello\n@Theory", members), undefined);
  assert.equal(addressedMember("@Nobody hi", members), undefined);
});

test("a draft with no mention goes to the coordinator, and @Theory does not", () => {
  assert.deepEqual(draftTarget("where are we", roster), { name: "Lead", lead: true });
  assert.deepEqual(draftTarget("@Theory check this", roster), { name: "Theory", lead: false });
  assert.deepEqual(draftTarget("@Nobody hi", roster), { name: "Lead", lead: true });
  assert.equal(draftTarget("hi", []), undefined);
});

test("agents talking to agents fold into one conversation, and lines to or from the user stay open", () => {
  const messages = [
    line({ id: "1", from: "user", to: "Lead", kind: "say", text: "go" }),
    line({ id: "2", from: "Lead", to: "Theory", kind: "task", text: "derive it" }),
    line({ id: "3", from: "Theory", to: "Lead", kind: "report", text: "done" }),
    line({ id: "4", from: "Lead", to: "user", kind: "status", text: "Theory is done, Numerics is not" }),
    line({ id: "5", from: "Theory", to: "user", kind: "say", text: "for you" }),
    line({ id: "6", from: "Lead", to: "user", kind: "say", text: "the bound holds" }),
  ];
  const rows = channelRows(messages, roster);
  assert.deepEqual(
    rows.map((row) =>
      row.kind === "conversation"
        ? `conversation:${row.messages.map((message) => message.id).join(",")}`
        : row.kind === "open"
          ? row.message.id
          : row.kind,
    ),
    ["1", "conversation:2,3,4", "5", "6"],
  );
  const conversation = rows[1];
  if (conversation?.kind !== "conversation") throw new Error("expected a conversation row");
  assert.equal(conversationLabel(conversation.messages), "Agent conversation · 3 messages");
  assert.equal(conversationLabel([messages[1]]), "Agent conversation");
  assert.equal(conversationLabel([messages[3]]), "Agent conversation");
});

test("agent talk after the user speaks stays in one conversation, even around a note to the user", () => {
  const rows = channelRows(
    [
      line({ id: "1", from: "user", to: "Lead", kind: "say", text: "contact the others" }),
      line({ id: "2", from: "Lead", to: "Theory", kind: "task", text: "ping" }),
      line({ id: "3", from: "Lead", to: "user", kind: "say", text: "asked them" }),
      line({ id: "4", from: "Theory", to: "Lead", kind: "report", text: "done" }),
      line({ id: "5", from: "user", to: "Lead", kind: "say", text: "thanks" }),
      line({ id: "6", from: "Lead", to: "Theory", kind: "say", text: "again" }),
    ],
    roster,
  );
  assert.deepEqual(
    rows.map((row) => (row.kind === "conversation" ? `c${row.messages.length}` : row.kind)),
    ["open", "c2", "open", "open", "c1"],
  );
});

test("history keeps a message that arrived before the snapshot", () => {
  const live = applyChannelEvent({ messages: [], queue: {} }, { kind: "message", message: hi });
  const older: ChannelMessage = { ...hi, id: "b", text: "earlier", time: 0 };
  const merged = mergeHistory(live, [older]);
  assert.deepEqual(
    merged.messages.map((message) => message.id),
    ["b", "a"],
  );
});

test("one line to several agents shows once, not once per delivery", () => {
  const roster = [
    { name: "Lead", role: "Lead", harness: "claude-code", color: "#fff", coordinator: true },
    { name: "Theory", role: "Theory", harness: "codex", color: "#fff", coordinator: false },
    { name: "Numerics", role: "Numerics", harness: "opencode", color: "#fff", coordinator: false },
  ] as RosterMember[];
  const ask = { from: "Lead", kind: "task" as const, text: "say hi", audience: ["Theory", "Numerics"] };
  const rows = channelRows(
    [
      { ...ask, id: "1", to: "Theory", time: 100 },
      { ...ask, id: "2", to: "Numerics", time: 101 },
      // The same words much later are a new ask.
      { ...ask, id: "3", to: "Theory", time: 9000 },
    ],
    roster,
  );
  const [conversation] = rows;
  assert.equal(rows.length, 1);
  assert.equal(conversation?.kind === "conversation" ? conversation.messages.length : 0, 2);
});

test("a thread is one card where it opened, and its lines read flat inside the thread", () => {
  const thread = { thread: "2" };
  const messages = [
    line({ id: "1", from: "user", to: "Lead", kind: "say", text: "go" }),
    line({
      id: "2",
      from: "Lead",
      to: "user",
      kind: "thread",
      text: "branch review",
      audience: ["Lead", "Theory"],
      threadStatus: "open",
      ...thread,
    }),
    line({ id: "3", from: "Lead", to: "Theory", kind: "say", text: "list them", ...thread }),
    line({ id: "4", from: "Theory", to: "Lead", kind: "report", text: "two", ...thread }),
    line({ id: "4a", from: "Lead", to: "Theory", kind: "say", text: "which is older?", ...thread }),
    line({ id: "4b", from: "user", to: "Theory", kind: "say", text: "and the third?", ...thread }),
    line({
      id: "5",
      from: "Lead",
      to: "user",
      kind: "thread",
      text: "two stale",
      threadStatus: "closed",
      ...thread,
    }),
    line({ id: "6", from: "Lead", to: "user", kind: "say", text: "all done" }),
  ];
  const rows = channelRows(messages, roster);
  assert.deepEqual(
    rows.map((row) => row.kind),
    ["open", "thread", "open"],
  );
  // Opened, the thread reads like a channel: no card, no open or close lines.
  assert.deepEqual(
    channelRows(
      messages.filter((message) => message.thread),
      roster,
      true,
    ).map((row) => (row.kind === "open" ? row.message.id : row.kind)),
    ["conversation", "4b"],
  );
  const row = rows[1];
  if (row?.kind !== "thread") throw new Error("expected a thread row");
  assert.equal(row.thread.status, "closed");
  assert.equal(row.thread.summary, "two stale");
  assert.equal(threadLabel(row.thread), "Thread: branch review · Lead, Theory · 4 messages");
});

test("a $ after a space or at the line start is the code being typed", () => {
  assert.deepEqual(taskQuery("$lo", 3), { start: 0, query: "lo" });
  assert.deepEqual(taskQuery("fix $code-re", 12), { start: 4, query: "code-re" });
  assert.deepEqual(taskQuery("fix $", 5), { start: 4, query: "" });
});

test("a $ inside a word or past a finished code is not a code being typed", () => {
  assert.equal(taskQuery("cost$5", 6), undefined);
  assert.equal(taskQuery("$login now", 10), undefined);
  assert.equal(taskQuery("", 0), undefined);
});

test("a # after a space or at the line start, before a letter, is the thread being typed", () => {
  assert.deepEqual(threadQuery("#da", 3), { start: 0, query: "da" });
  assert.deepEqual(threadQuery("see #step-s", 11), { start: 4, query: "step-s" });
  assert.deepEqual(threadQuery("see #", 5), { start: 4, query: "" });
  // A heading, a number, a color, and a URL fragment never open the menu.
  assert.equal(threadQuery("# Head", 6), undefined);
  assert.equal(threadQuery("PR #175", 7), undefined);
  assert.equal(threadQuery("a#da", 4), undefined);
  assert.equal(threadQuery("done #damping ", 14), undefined);
});
