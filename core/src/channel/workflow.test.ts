import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelMessage, Verdict } from "../protocol.js";
import { Trace } from "../trace.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { callChannelTool } from "./mcp.js";
import { rosterFromConfig } from "./roster.js";
import { foldThreads } from "./threads.js";
import { endsLoop, LOOP_ROUNDS, sameModel } from "./workflow.js";

// Lead opens a loop with Numerics as generator and Reviewer as critic. `script` plays each reply, and
// `verdicts` is what the critic would call critic_verdict with, one per review. No model, no key.
function loopChannel(
  verdicts: Array<Verdict | undefined>,
  opened?: ChannelMessage[],
  script?: (turn: ChannelTurn) => string | undefined,
) {
  const ran: string[] = [];
  const prompts: Array<{ name: string; prompt: string }> = [];
  let review = 0;
  const channel: Channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    run: async (turn) => {
      const name = turn.member.name;
      ran.push(name);
      prompts.push({ name, prompt: turn.prompt });
      const scripted = script?.(turn);
      if (scripted !== undefined) return scripted;
      if (name === "Lead" && turn.prompt.includes("run it")) {
        channel.startThread("Lead", "Damping study", ["Numerics", "Reviewer"], "Sweep the damping.", {
          workflow: { generator: "Numerics", critic: "Reviewer" },
        });
        return "Started #damping.";
      }
      if (name === "Numerics") return `draft ${ran.filter((item) => item === "Numerics").length}`;
      if (name === "Reviewer") {
        const decision = verdicts[review++];
        if (decision)
          channel.giveVerdict("Reviewer", decision, decision === "revise" ? "halve the step" : undefined);
        return decision ? "" : "needs work";
      }
      return "noted";
    },
    emit: () => {},
    opened,
    now: () => 0,
  });
  return { channel, ran, prompts };
}

const thread = (channel: Channel) => foldThreads(channel.history())[0];

test("the stop rule: approve ends it, revise ends it only at the round bound", () => {
  assert.equal(endsLoop("approve", 1, LOOP_ROUNDS), "approved");
  assert.equal(endsLoop("revise", 1, LOOP_ROUNDS), undefined);
  assert.equal(endsLoop("revise", LOOP_ROUNDS, LOOP_ROUNDS), "rounds");
});

test("a loop runs generator, critic, generator, critic, and ends on an approve verdict", async () => {
  const { channel, ran, prompts } = loopChannel(["revise", "approve"]);
  channel.send("run it");
  await channel.settled();
  // Only the generator is woken at first. The critic reads the brief in its own session when the draft arrives.
  assert.deepEqual(ran, ["Lead", "Numerics", "Reviewer", "Numerics", "Reviewer", "Lead"]);
  const reviewer = prompts.find((turn) => turn.name === "Reviewer")?.prompt ?? "";
  assert.match(reviewer, /Sweep the damping\./);
  assert.match(reviewer, /You are the critic of a loop/);
  assert.match(prompts.filter((turn) => turn.name === "Numerics")[1]?.prompt ?? "", /halve the step/);
  assert.equal(thread(channel)?.ended, "approved");
  assert.equal(thread(channel)?.round, 2);
  assert.equal(thread(channel)?.status, "open");
  assert.match(
    channel.history().find((line) => line.text.startsWith("Loop ended"))?.text ?? "",
    /approved in round 2/,
  );
  // The lead is told, with the last review, and can close.
  assert.match(prompts.at(-1)?.prompt ?? "", /Loop ended/);
  channel.endThread("Lead", "Stable under 2/g.");
  assert.equal(thread(channel)?.status, "closed");
});

test("without an approve the core ends the loop at its round bound", async () => {
  const { channel, ran } = loopChannel([]);
  channel.send("run it");
  await channel.settled();
  assert.equal(ran.filter((name) => name === "Reviewer").length, LOOP_ROUNDS);
  assert.equal(ran.filter((name) => name === "Numerics").length, LOOP_ROUNDS);
  assert.equal(thread(channel)?.ended, "rounds");
  assert.equal(thread(channel)?.round, LOOP_ROUNDS);
  assert.equal(ran.at(-1), "Lead");
});

test("a critic that only calls the tool and says nothing still moves the loop", async () => {
  const { channel, ran } = loopChannel(["approve"]);
  channel.send("run it");
  await channel.settled();
  assert.deepEqual(ran, ["Lead", "Numerics", "Reviewer", "Lead"]);
  assert.equal(thread(channel)?.ended, "approved");
});

test("only the critic of a running loop may give a verdict, and ask_agent is refused in a loop", async () => {
  const errors: string[] = [];
  const { channel } = loopChannel(["approve"], undefined, (turn) => {
    if (turn.member.name !== "Numerics" || !turn.thread) return undefined;
    for (const attempt of [
      () => channel.giveVerdict("Numerics", "approve"),
      () => channel.ask("Numerics", "Reviewer", "is this ok?"),
    ])
      Promise.resolve()
        .then(attempt)
        .catch((error: Error) => errors.push(error.message));
    return "draft";
  });
  channel.send("run it");
  await channel.settled();
  assert.match(errors.join("\n"), /Only the critic of a loop thread/);
  assert.match(errors.join("\n"), /This thread is a loop/);
  assert.throws(
    () =>
      channel.startThread("Lead", "Bad", ["Numerics"], "go", {
        workflow: { generator: "Numerics", critic: "Numerics" },
      }),
    /two different members/,
  );
});

test("Stop closes the thread as stopped by you and the loop does not go on", async () => {
  let stopped: string[] = [];
  const { channel, ran } = loopChannel(["revise", "revise"], undefined, (turn) => {
    if (turn.member.name === "Reviewer" && turn.thread) {
      stopped = channel.stopThread("damping");
      return "";
    }
    return undefined;
  });
  channel.send("run it");
  await channel.settled();
  assert.deepEqual(stopped, ["Reviewer"]);
  assert.equal(thread(channel)?.status, "closed");
  assert.equal(thread(channel)?.summary, "Stopped by you");
  assert.deepEqual(ran, ["Lead", "Numerics", "Reviewer"]);
});

test("a restart in round 2 continues in round 2, and a steering line goes to the role that is next", async () => {
  const first = loopChannel(["revise"]);
  first.channel.send("run it");
  await first.channel.settled();
  // The log as a crash would leave it, right after the critic's first revise line.
  const all = first.channel.history();
  const history = all.slice(0, all.findIndex((line) => line.verdict) + 1);
  const midway = foldThreads(history)[0];
  assert.equal(midway?.round, 2);
  assert.equal(midway?.ended, undefined);

  const restarted = loopChannel(["approve"], history);
  restarted.channel.send("keep it short", [], "damping");
  await restarted.channel.settled();
  assert.deepEqual(restarted.ran, ["Numerics", "Reviewer", "Lead"]);
  assert.equal(thread(restarted.channel)?.round, 2);
  assert.equal(thread(restarted.channel)?.ended, "approved");
});

test("the tools pass the verdict and the loop's roles to the core, and no round count", async () => {
  const calls: Array<[string, unknown]> = [];
  const call = async (method: string, params: unknown) => {
    calls.push([method, params]);
    return method === "channel/thread/open" ? { id: "damping" } : { note: "ok" };
  };
  await callChannelTool(
    "critic_verdict",
    { decision: "revise", feedback: "halve it" },
    call as never,
    "Reviewer",
  );
  await callChannelTool(
    "open_thread",
    {
      topic: "Damping",
      participants: ["Numerics", "Reviewer"],
      message: "go",
      workflow: { kind: "loop", generator: "Numerics", critic: "Reviewer", max_rounds: 99 },
    },
    call as never,
    "Lead",
  );
  assert.deepEqual(calls[0], [
    "channel/thread/verdict",
    { from: "Reviewer", decision: "revise", feedback: "halve it" },
  ]);
  assert.deepEqual((calls[1]?.[1] as { workflow?: unknown } | undefined)?.workflow, {
    kind: "loop",
    generator: "Numerics",
    critic: "Reviewer",
  });
  await assert.rejects(() =>
    callChannelTool("critic_verdict", { decision: "maybe" }, call as never, "Reviewer"),
  );
});

test("a loop refuses a critic on the generator's model, and accepts a different one", () => {
  const roster = rosterFromConfig({
    agent: [
      { name: "Lead", harness: "claude-code", coordinator: true },
      { name: "Writer", harness: "claude-code", model: "sonnet" },
      { name: "Checker", harness: "claude-code", model: "sonnet", effort: "high" },
      { name: "Sharp", harness: "claude-code", model: "opus" },
      { name: "Other", harness: "codex" },
    ],
  });
  const [, writer, checker, sharp, other] = roster;
  assert.ok(writer && checker && sharp && other);
  assert.equal(sameModel(writer, checker), true);
  assert.equal(sameModel(writer, sharp), false);
  assert.equal(sameModel(writer, other), false);

  const channel = new Channel({
    roster,
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    run: async () => "ok",
    emit: () => {},
    now: () => 0,
  });
  const open = (critic: string) =>
    channel.startThread("Lead", "Review", ["Writer", critic], "go", {
      workflow: { generator: "Writer", critic },
    });
  assert.throws(() => open("Checker"), /Checker runs the same model as the generator Writer/);
  assert.equal(foldThreads(channel.history()).length, 0);
  assert.doesNotThrow(() => open("Sharp"));
});
