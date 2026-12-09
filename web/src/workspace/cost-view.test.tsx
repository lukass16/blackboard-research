import assert from "node:assert/strict";
import { test } from "node:test";
import { foldThreads } from "@lilac/core/channel-threads";
import type { ChannelMessage, CostState, RosterMember, TaskCost } from "@lilac/core/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { CostBody } from "./CostView";
import { formatSpan, limitMeters, shareOf, usageChips } from "./cost";
import { ThreadHeader } from "./ThreadHeader";

const DAY = 86_400_000;
const limit = { tokens: 50_000_000, usd: 100, days: 30 };
const task = (usage: Partial<TaskCost>): TaskCost => ({
  tokens: 0,
  ms: 0,
  turns: 0,
  grants: 0,
  limit,
  since: 0,
  ...usage,
});
const state = (tasks: Record<string, TaskCost>): CostState => ({
  project: { tokens: 4_000_000, ms: 7_800_000, turns: 20, usd: 12.4 },
  tasks,
  defaults: limit,
});

test("time reads as seconds, minutes, hours and days", () => {
  assert.deepEqual([40_000, 12 * 60_000, 7_800_000, 3 * DAY + 4 * 3_600_000].map(formatSpan), [
    "40s",
    "12m",
    "2h 10m",
    "3d 4h",
  ]);
});

test("money is a chip only when an API key paid for it", () => {
  assert.deepEqual(usageChips({ tokens: 1_200_000, ms: 60_000, turns: 1, usd: 3.1 }), [
    "1.2M tokens",
    "1m",
    "1 turn",
    "$3.10",
  ]);
  assert.deepEqual(usageChips({ tokens: 950, ms: 5_000, turns: 3 }), ["950 tokens", "5s", "3 turns"]);
});

test("limit meters show how far a Task is, with no money meter on a plan login", () => {
  const meters = limitMeters(task({ tokens: 45_000_000, usd: 10, since: 0 }), 3 * DAY);
  assert.deepEqual(
    meters.map((meter) => [meter.label, meter.text, Math.round(meter.fraction * 100)]),
    [
      ["Tokens", "45M of 50M", 90],
      ["Money", "$10.00 of $100", 10],
      ["Days", "3 of 30", 10],
    ],
  );
  assert.deepEqual(
    limitMeters(task({ tokens: 10 }), 0).map((meter) => meter.label),
    ["Tokens", "Days"],
  );
  assert.equal(shareOf({ tokens: 1, ms: 0, turns: 0 }, { tokens: 4, ms: 0, turns: 0 }), 0.25);
});

test("the project window lists the total and each Task, biggest first, with its share bar", () => {
  const html = renderToStaticMarkup(
    <CostBody
      now={0}
      state={state({ gamma: task({ tokens: 1_000_000 }), damping: task({ tokens: 3_000_000, usd: 9 }) })}
    />,
  );
  assert.match(html, /Project/);
  assert.match(html, /4M tokens/);
  assert.ok(html.indexOf("Damping") < html.indexOf("Gamma"));
  assert.match(html, /75% of the project&#x27;s tokens/);
  // The project window has no limit meters. A Task's own window does.
  assert.doesNotMatch(html, /Limits/);
  const own = renderToStaticMarkup(
    <CostBody now={0} code="damping" state={state({ damping: task({ tokens: 3_000_000 }) })} />,
  );
  assert.match(own, /aria-label="Limits"/);
  assert.doesNotMatch(own, /Project total/);
  assert.match(renderToStaticMarkup(<CostBody now={0} code="none" state={state({})} />), /Nothing used yet/);
});

test("a paused workflow shows Continue in its header, and only while it is open", () => {
  const members: RosterMember[] = [
    { name: "Lead", role: "lead", harness: "claude-code", color: "#a89bcc", coordinator: true },
  ];
  const lines = [
    {
      id: "o",
      from: "Lead",
      to: "user",
      time: 1,
      thread: "damping",
      kind: "thread",
      threadStatus: "open",
      text: "Damping loop",
      audience: ["Numerics", "Reviewer"],
      workflow: { kind: "loop", generator: "Numerics", critic: "Reviewer", maxRounds: 4 },
      task: "damping",
    },
    {
      id: "p",
      from: "channel",
      to: "user",
      time: 2,
      thread: "damping",
      kind: "notice",
      text: "Paused: Damping used 50M of 50M tokens.",
      hold: "paused",
    },
  ] as ChannelMessage[];
  const header = (all: ChannelMessage[]) =>
    renderToStaticMarkup(
      <ThreadHeader
        thread={foldThreads(all)[0] as never}
        members={members}
        onBack={() => {}}
        onStop={() => {}}
        onContinue={() => {}}
      />,
    );
  assert.match(header(lines), /Paused at its limit/);
  assert.match(header(lines), />Continue</);
  assert.doesNotMatch(header(lines.slice(0, 1)), /Continue/);
  const continued = [...lines, { ...lines[1], id: "c", time: 3, hold: "continued", text: "Continued" }];
  assert.doesNotMatch(header(continued as ChannelMessage[]), /Continue</);
});
