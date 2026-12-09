import assert from "node:assert/strict";
import { test } from "node:test";
import { foldThreads } from "@lilac/core/channel-threads";
import type { ChannelMessage, RosterMember } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { ThreadsPane } from "../shell/Sidebar";
import { ThreadHeader } from "./ThreadHeader";
import { loopChip } from "./thread-loop";

const members: RosterMember[] = [
  { name: "Lead", role: "lead", harness: "claude-code", color: "#a89bcc", coordinator: true },
  { name: "Theory", role: "theory", harness: "codex", color: "#7f9fcf", coordinator: false },
  { name: "Reviewer", role: "review", harness: "claude-code", color: "#d1b27a", coordinator: false },
];

// A loop thread: the open line, a draft, then the lines given (a critic review carries a verdict).
function loop(...lines: Array<Partial<ChannelMessage>>): ChannelMessage[] {
  const base = { thread: "writeup", to: "user", time: 1 } as const;
  return [
    {
      ...base,
      id: "o",
      from: "Lead",
      kind: "thread",
      threadStatus: "open",
      text: "Writeup",
      audience: ["Theory", "Reviewer"],
      workflow: { kind: "loop", generator: "Theory", critic: "Reviewer", maxRounds: 4 },
    },
    { ...base, id: "d", from: "Theory", to: "Reviewer", kind: "say", text: "draft" },
    ...lines.map((line, index) => ({
      ...base,
      id: `x${index}`,
      from: "Reviewer",
      kind: "say" as const,
      text: "review",
      ...line,
    })),
  ];
}

const only = (lines: ChannelMessage[]) => {
  const [thread] = foldThreads(lines);
  assert.ok(thread);
  return thread;
};

test("the chip reads the round from the log, then how the loop ended", () => {
  assert.equal(loopChip(only(loop())), "Theory ⇄ Reviewer · round 1 of 4");
  assert.equal(loopChip(only(loop({ verdict: "revise" }))), "Theory ⇄ Reviewer · round 2 of 4");
  assert.equal(loopChip(only(loop({ verdict: "approve" }))), "Theory ⇄ Reviewer · approved in round 1");
  const capped = loop(...Array.from({ length: 4 }, () => ({ verdict: "revise" as const })));
  assert.equal(loopChip(only(capped)), "Theory ⇄ Reviewer · stopped at round 4 of 4");
  const stopped = [
    ...loop({ verdict: "revise" }),
    {
      id: "c",
      thread: "writeup",
      from: "user",
      to: "user",
      kind: "thread" as const,
      threadStatus: "closed" as const,
      text: "Stopped by you",
      time: 2,
    },
  ];
  assert.equal(loopChip(only(stopped)), "Theory ⇄ Reviewer · stopped in round 2");
  // A free-talk thread has no chip.
  const free = loop().map(({ workflow: _, ...line }) => line);
  assert.equal(loopChip(only(free)), undefined);
});

test("the header and the list row offer Stop only while the loop runs", () => {
  const header = (lines: ChannelMessage[]) =>
    renderToStaticMarkup(
      <ThreadHeader
        thread={only(lines)}
        members={members}
        onBack={() => {}}
        onStop={() => {}}
        onContinue={() => {}}
      />,
    );
  const row = (lines: ChannelMessage[]) =>
    renderToStaticMarkup(
      <ThreadsPane
        threads={foldThreads(lines)}
        messages={lines}
        members={members}
        onOpen={() => {}}
        onStop={() => {}}
      />,
    );
  const running = loop({ verdict: "revise" });
  assert.match(header(running), /round 2 of 4/);
  assert.match(header(running), />Stop</);
  assert.match(row(running), /Stop thread Writeup/);
  assert.match(row(running), />2\/4</);

  // Approved: the lead's close is all that is left. A free-talk thread never shows Stop.
  const approved = loop({ verdict: "approve" });
  assert.equal(header(approved).includes(">Stop<"), false);
  assert.equal(row(approved).includes("Stop thread"), false);
  const free = loop().map(({ workflow: _, ...line }) => line);
  assert.equal(header(free).includes(">Stop<"), false);
});
