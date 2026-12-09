import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelMessage, Verdict } from "../protocol.js";
import { Trace } from "../trace.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { callChannelTool } from "./mcp.js";
import { rosterFromConfig } from "./roster.js";
import { foldThreads } from "./threads.js";
import { makeSweep, nextInSweep, SWEEP_ROUNDS } from "./workflow.js";

// One sweep on the Task `damping`: two readers, a writer, a checker and a critic on another model.
const roster = rosterFromConfig({
  agent: [
    { name: "Lead", harness: "claude-code", coordinator: true },
    { name: "Ann", harness: "codex" },
    { name: "Bo", harness: "codex" },
    { name: "Writer", harness: "claude-code" },
    { name: "Checker", harness: "claude-code" },
    { name: "Critic", harness: "codex", model: "gpt-5" },
    { name: "Twin", harness: "claude-code" },
  ],
});
const sweep = {
  kind: "sweep" as const,
  readers: ["Ann", "Bo"],
  writer: "Writer",
  checker: "Checker",
  critic: "Critic",
};
const participants = ["Ann", "Bo", "Writer", "Checker", "Critic"];

type Saved = { code: string; role: string; by: string; verdict: Verdict; text: string };

// `check` and `critic` are the verdicts each judge would call critic_verdict with, one per turn. No model, no key.
function sweepChannel({
  check = [],
  critic = [],
  briefed = true,
  blocked,
  probe = false,
  opened,
}: {
  check?: Array<Verdict | undefined>;
  critic?: Array<Verdict | undefined>;
  briefed?: boolean;
  blocked?: () => string | undefined;
  /** Each role tries what it may not do, and the refusals are collected. */
  probe?: boolean;
  opened?: ChannelMessage[];
} = {}) {
  const ran: string[] = [];
  const prompts: Array<{ name: string; prompt: string }> = [];
  const saved: Saved[] = [];
  const assigned: string[] = [];
  const refusals: string[] = [];
  const refused = (error: Error) => void refusals.push(error.message);
  const verdicts = { Checker: check, Critic: critic };
  const channel: Channel = new Channel({
    roster,
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    beginTask: (code, members) => {
      if (!briefed) throw new Error(`$${code} has no accepted brief`);
      assigned.push(...members);
      return code;
    },
    saveReview: async (review) => void saved.push(review),
    blockApproval: async () => blocked?.(),
    run: async (turn: ChannelTurn) => {
      const name = turn.member.name;
      ran.push(name);
      prompts.push({ name, prompt: turn.prompt });
      if (name === "Lead" && turn.prompt.includes("run it")) {
        channel.startThread("Lead", "Damping sweep", participants, "Sweep the damping.", {
          workflow: sweep,
          task: "damping",
        });
        return "Started #damping-sweep.";
      }
      if (probe && name === "Writer") await channel.ask("Writer", "Checker", "is it fine?").catch(refused);
      if (name === "Writer") return `report ${ran.filter((item) => item === "Writer").length}`;
      if (name === "Checker" || name === "Critic") {
        const decision = verdicts[name].shift();
        if (probe && name === "Checker")
          for (const other of ["Critic", "Writer"])
            await channel.giveVerdict(other, "approve").catch(refused);
        // A refused verdict is an error to the tool call, and the reply then counts as a revise.
        const given =
          decision &&
          (await channel
            .giveVerdict(name, decision, decision === "revise" ? "fix the quote" : undefined)
            .then(
              () => true,
              (error: Error) => (refused(error), false),
            ));
        return given ? "" : "needs work";
      }
      return name === "Lead" ? "noted" : `claims from ${name}`;
    },
    emit: () => {},
    opened,
    now: () => 0,
  });
  return { channel, ran, prompts, saved, assigned, refusals };
}

const thread = (channel: Channel) => foldThreads(channel.history())[0];

test("the stages are read from the lines: readers in any order, then the writer, the checker, the critic", () => {
  const workflow = makeSweep(sweep.readers, "Writer", "Checker", "Critic", participants);
  const state = (...lines: Array<[string, Verdict?]>) =>
    nextInSweep(
      workflow,
      lines.map(([from, verdict]) => ({ from, verdict })),
      "Lead",
    );
  assert.deepEqual([state().stage, state().next], ["read", ["Ann", "Bo"]]);
  assert.deepEqual(state(["Bo"]).next, ["Ann"]);
  assert.deepEqual([state(["Bo"], ["Ann"]).stage, state(["Bo"], ["Ann"]).next], ["write", ["Writer"]]);
  assert.equal(state(["Ann"], ["Bo"], ["Writer"]).stage, "check");
  assert.equal(state(["Ann"], ["Bo"], ["Writer"], ["Checker", "approve"]).stage, "critic");
  // A revise from either judge sends the report back to the writer and starts the next round.
  const back = state(["Ann"], ["Bo"], ["Writer"], ["Checker", "revise"]);
  assert.deepEqual([back.stage, back.round, back.next], ["write", 2, ["Writer"]]);
  const done = state(["Ann"], ["Bo"], ["Writer"], ["Checker", "approve"], ["Critic", "approve"]);
  assert.deepEqual([done.ended, done.next], ["approved", ["Lead"]]);
  // The last round's revise ends the sweep.
  const revise = (judge: string): Array<[string, Verdict?]> => [["Writer"], [judge, "revise"]];
  const spent = state(
    ["Ann"],
    ["Bo"],
    ...Array.from({ length: SWEEP_ROUNDS }, () => revise("Checker")).flat(),
  );
  assert.deepEqual([spent.ended, spent.round], ["rounds", SWEEP_ROUNDS]);
});

test("a sweep asks for 1 to 5 readers, four different roles, and all of them in the thread", () => {
  assert.throws(() => makeSweep([], "W", "C", "K", ["W", "C", "K"]), /1 to 5 readers/);
  assert.throws(() => makeSweep(["A"], "A", "C", "K", ["A", "C", "K"]), /must be different members/);
  assert.throws(() => makeSweep(["A"], "W", "C", "K", ["A", "W", "C"]), /K must be one of the thread's/);
});

test("a whole sweep: readers, writer, checker revise, writer, checker approve, critic approve, lead told", async () => {
  const { channel, ran, prompts, saved, assigned } = sweepChannel({
    check: ["revise", "approve"],
    critic: ["approve"],
  });
  channel.send("run it");
  await channel.settled();
  // Only the readers are woken at first. The writer wakes once, when the last of them has answered.
  assert.deepEqual(ran.slice(0, 1), ["Lead"]);
  assert.deepEqual(ran.slice(1, 3).sort(), ["Ann", "Bo"]);
  assert.deepEqual(ran.slice(3), ["Writer", "Checker", "Writer", "Checker", "Critic", "Lead"]);
  const writer = prompts.find((turn) => turn.name === "Writer")?.prompt ?? "";
  assert.match(writer, /claims from Ann/);
  assert.match(writer, /claims from Bo/);
  assert.match(writer, /You are the writer of a literature sweep on \$damping/);
  assert.match(prompts.filter((turn) => turn.name === "Writer")[1]?.prompt ?? "", /fix the quote/);
  assert.match(
    prompts.find((turn) => turn.name === "Critic")?.prompt ?? "",
    /You are the critic of a literature sweep/,
  );
  assert.deepEqual(
    [thread(channel)?.ended, thread(channel)?.round, thread(channel)?.task],
    ["approved", 2, "damping"],
  );
  assert.deepEqual(
    saved.map((review) => [review.role, review.by, review.verdict]),
    [
      ["check", "Checker", "revise"],
      ["check", "Checker", "approve"],
      ["critic", "Critic", "approve"],
    ],
  );
  assert.deepEqual([...new Set(assigned)].sort(), participants.slice().sort());
  assert.match(prompts.at(-1)?.prompt ?? "", /Sweep ended: Critic approved in round 2/);
});

test("a sweep that reaches the last round without an approve ends and says so", async () => {
  const { channel, ran } = sweepChannel({ check: ["approve", "approve", "approve"], critic: [] });
  channel.send("run it");
  await channel.settled();
  assert.equal(ran.filter((name) => name === "Critic").length, SWEEP_ROUNDS);
  assert.equal(ran.filter((name) => name === "Writer").length, SWEEP_ROUNDS);
  assert.equal(thread(channel)?.ended, "rounds");
  assert.equal(ran.at(-1), "Lead");
  assert.match(channel.history().find((line) => line.text.startsWith("Sweep ended"))?.text ?? "", /3 rounds/);
});

test("a Task with no accepted brief is refused, and so is a sweep with no Task or a critic on the writer's model", () => {
  const open =
    (task?: string, critic = "Critic") =>
    () =>
      sweepChannel({ briefed: task !== "bare" }).channel.startThread("Lead", "Sweep", participants, "go", {
        workflow: { ...sweep, critic },
        ...(task ? { task } : {}),
      });
  assert.throws(open("bare"), /no accepted brief/);
  assert.throws(open(), /A sweep works on a Task/);
  const { channel } = sweepChannel();
  assert.throws(
    () =>
      channel.startThread("Lead", "Sweep", [...participants, "Twin"], "go", {
        workflow: { ...sweep, critic: "Twin" },
        task: "damping",
      }),
    /Twin runs the same model as the writer Writer/,
  );
  assert.equal(foldThreads(channel.history()).length, 0);
});

test("the checker cannot approve while a hard check fails, and its reply then counts as a revise", async () => {
  let hard: string | undefined = "1 checked: 1 hard failure.\nfail quote x: not found";
  const { channel, saved, refusals } = sweepChannel({
    blocked: () => {
      const reason = hard;
      hard = undefined;
      return reason;
    },
    check: ["approve", "approve"],
    critic: ["approve"],
  });
  channel.send("run it");
  await channel.settled();
  assert.match(refusals.join("\n"), /cannot approve yet.*hard failure/s);
  assert.deepEqual(
    saved.map((review) => [review.role, review.verdict]),
    [
      ["check", "revise"],
      ["check", "approve"],
      ["critic", "approve"],
    ],
  );
  assert.equal(thread(channel)?.ended, "approved");
});

test("only the checker and the critic give a verdict, and ask_agent is refused in a sweep", async () => {
  const { channel, refusals } = sweepChannel({ check: ["approve"], critic: ["approve"], probe: true });
  channel.send("run it");
  await channel.settled();
  assert.equal(
    refusals.filter((message) =>
      /Only the critic of a loop thread, or the checker or critic of a sweep/.test(message),
    ).length,
    2,
  );
  assert.ok(refusals.some((message) => /This thread is a sweep/.test(message)));
  assert.equal(thread(channel)?.ended, "approved");
});

test("a restart in round 2 continues there, and a steering line goes to the role that is next", async () => {
  const first = sweepChannel({ check: ["revise"] });
  first.channel.send("run it");
  await first.channel.settled();
  // The log as a crash would leave it, right after the checker's first revise line.
  const all = first.channel.history();
  const history = all.slice(0, all.findIndex((line) => line.verdict) + 1);
  const midway = thread({ history: () => history } as Channel);
  assert.deepEqual([midway?.stage, midway?.round, midway?.waiting], ["write", 2, ["Writer"]]);

  const restarted = sweepChannel({ check: ["approve"], critic: ["approve"], opened: history });
  restarted.channel.send("keep it short", [], thread(first.channel)?.id);
  await restarted.channel.settled();
  assert.deepEqual(restarted.ran, ["Writer", "Checker", "Critic", "Lead"]);
  assert.equal(thread(restarted.channel)?.ended, "approved");
});

test("the tools pass the sweep's roles and Task to the core, and no round count", async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const call = async (method: string, params?: unknown) => {
    calls.push({ method, params: params as Record<string, unknown> });
    return method === "channel/thread/open" ? { id: "damping-sweep" } : { note: "ok" };
  };
  await callChannelTool(
    "open_thread",
    {
      topic: "Damping sweep",
      participants,
      message: "go",
      workflow: {
        kind: "sweep",
        readers: ["Ann", "Bo"],
        writer: "Writer",
        checker: "Checker",
        critic: "Critic",
      },
      task: "$Damping",
    },
    call as never,
    "Lead",
  );
  assert.deepEqual(calls[0]?.params.workflow, sweep);
  assert.equal(calls[0]?.params.task, "damping");
});
