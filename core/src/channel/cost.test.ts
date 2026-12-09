import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ChannelMessage, Verdict } from "../protocol.js";
import { Cost } from "../tasks/cost.js";
import { Trace } from "../trace.js";
import { Channel } from "./engine.js";
import { rosterFromConfig } from "./roster.js";
import { foldThreads } from "./threads.js";

// A loop on the Task `damping`. Each draft is about 100 tokens, so a 450-token limit pauses it in round 2.
async function costChannel(
  opened?: ChannelMessage[],
  root?: string,
  verdicts: Verdict[] = ["revise", "approve"],
) {
  const dir = root ?? (await mkdtemp(path.join(tmpdir(), "lilac-cost-")));
  const clock = { now: 0 };
  const cost = await Cost.open(dir, {
    limitOf: () => ({ tokens: 450 }),
    measure: async () => undefined,
    now: () => clock.now,
  });
  const ran: string[] = [];
  const channel: Channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    cost,
    beginTask: (code) => code,
    run: async (turn) => {
      const name = turn.member.name;
      ran.push(name);
      clock.now += 1_000;
      if (name === "Lead" && turn.prompt.includes("run it")) {
        channel.startThread("Lead", "Damping study", ["Numerics", "Reviewer"], "Draft it.", {
          workflow: { generator: "Numerics", critic: "Reviewer" },
          task: "damping",
        });
        return "Started #damping-study.";
      }
      if (name === "Numerics") return "draft ".repeat(70);
      if (name === "Reviewer") {
        const decision = verdicts.shift();
        if (decision) await channel.giveVerdict("Reviewer", decision, "again");
        return "";
      }
      return "noted";
    },
    emit: () => {},
    opened,
    now: () => clock.now,
  });
  return { channel, cost, ran, dir };
}

const thread = (channel: Channel) => foldThreads(channel.history())[0];
const id = (channel: Channel) => thread(channel)?.id ?? "";

test("a workflow pauses at its Task's limit with one line, and Continue lets it go on", async () => {
  const { channel, cost, ran } = await costChannel();
  channel.send("run it");
  await channel.settled();
  // Two drafts and a review pass the limit, so the next draft is not taken.
  assert.equal(ran.at(-1), "Numerics");
  const paused = thread(channel);
  assert.match(paused?.paused ?? "", /^Paused: Damping used/);
  assert.equal(channel.history().filter((line) => line.hold === "paused").length, 1);
  const before = ran.length;

  // Continue grants the same amount again and sends the pending line, and the loop runs on.
  await channel.continueThread(id(channel));
  await channel.settled();
  assert.ok(ran.length > before);
  assert.equal(cost.limit("damping").tokens, 900);
  assert.equal(thread(channel)?.ended, "approved");
  assert.equal(channel.history().filter((line) => line.hold === "continued").length, 1);
});

test("a restart keeps the pause and the totals, and Continue works after it", async () => {
  const first = await costChannel();
  first.channel.send("run it");
  await first.channel.settled();
  assert.ok(thread(first.channel)?.paused);
  const used = first.cost.state([{ code: "damping" } as never]).tasks.damping?.tokens ?? 0;
  assert.ok(used > 0);

  const restarted = await costChannel(first.channel.history(), first.dir, ["approve"]);
  assert.ok(thread(restarted.channel)?.paused);
  assert.equal(restarted.cost.state([{ code: "damping" } as never]).tasks.damping?.tokens, used);
  await assert.rejects(restarted.channel.continueThread("nope"), /No thread/);
  await restarted.channel.continueThread(id(restarted.channel));
  await restarted.channel.settled();
  assert.ok(restarted.ran.length > 0);
  assert.equal(thread(restarted.channel)?.paused, undefined);
});

test("only a paused thread can continue", async () => {
  const { channel } = await costChannel();
  channel.send("run it");
  await channel.settled();
  await channel.continueThread(id(channel));
  await channel.settled();
  await assert.rejects(channel.continueThread(id(channel)), /is not paused|is closed/);
});
