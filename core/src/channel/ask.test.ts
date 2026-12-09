import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelTopology } from "../protocol.js";
import { replyToMcp } from "../research/mcp.js";
import { Trace } from "../trace.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { callChannelTool } from "./mcp.js";
import { rosterFromConfig } from "./roster.js";
import { foldThreads } from "./threads.js";

// Each stub turn may call the channel tools mid-turn, which is what the lilac MCP server does.
function harness(
  run: (turn: ChannelTurn, channel: Channel) => Promise<string>,
  options: { topology?: ChannelTopology; askWaitMs?: number; readRules?: () => Promise<string> } = {},
) {
  const trace = new Trace();
  const ran: string[] = [];
  const channel: Channel = new Channel({
    roster: rosterFromConfig({}),
    trace,
    readSummary: async () => "",
    cwd: async () => "/project",
    run: (turn) => {
      ran.push(turn.member.name);
      return run(turn, channel);
    },
    emit: () => {},
    now: () => 0,
    ...options,
  });
  const lines = () =>
    channel.history().map(({ from, to, kind, text, doneWhen }) => ({
      from,
      to,
      kind,
      text,
      ...(doneWhen ? { doneWhen } : {}),
    }));
  return { channel, trace, ran, lines };
}

test("a waiting ask returns the callee's reply as the tool result, inside the caller's turn", async () => {
  const { channel, trace, ran, lines } = harness(async (turn, channel) => {
    if (turn.member.name === "Theory") return "The bound is dt < 2/L.";
    const answer = await channel.ask("Lead", "Theory", "Derive the bound.", {
      doneWhen: "it is in NOTES.md",
    });
    return `Theory says: ${answer}`;
  });
  channel.send("What is the stability bound?");
  await channel.settled();
  // Same lines an @ would make, so the chat is unchanged. Lead ran once: the answer came back inline.
  assert.deepEqual(lines(), [
    { from: "user", to: "Lead", kind: "say", text: "What is the stability bound?" },
    { from: "Lead", to: "Theory", kind: "task", text: "Derive the bound.", doneWhen: "it is in NOTES.md" },
    { from: "Theory", to: "Lead", kind: "report", text: "The bound is dt < 2/L." },
    { from: "Lead", to: "user", kind: "say", text: "Theory says: The bound is dt < 2/L." },
  ]);
  assert.deepEqual(ran, ["Lead", "Theory"]);
  // The agent tree hangs the callee under its caller.
  assert.ok(
    trace.events.some(
      (event) => event.agent === "Lead" && event.kind === "delegate" && event.to === "Theory",
    ),
  );
});

test("a slow callee's reply arrives as the caller's next turn", async () => {
  const prompts: string[] = [];
  const { channel, ran } = harness(
    async (turn, channel) => {
      if (turn.member.name === "Theory") {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return "Late bound.";
      }
      prompts.push(turn.prompt);
      if (prompts.length > 1) return "Got it.";
      return channel.ask("Lead", "Theory", "Derive the bound.");
    },
    { askWaitMs: 5 },
  );
  channel.send("Go");
  await channel.settled();
  assert.deepEqual(ran, ["Lead", "Theory", "Lead"]);
  assert.match(channel.history()[2]?.text ?? "", /Theory is still working/);
  assert.match(prompts[1] ?? "", /Theory: Late bound\./);
});

test("wait false sends at once and the reply is the caller's next message", async () => {
  const results: string[] = [];
  const { channel, ran } = harness(async (turn, channel) => {
    if (turn.member.name === "Theory") return "Done.";
    if (ran.filter((name) => name === "Lead").length > 1) return "Thanks.";
    results.push(await channel.ask("Lead", "Theory", "Start the sweep.", { wait: false }));
    return "Started Theory.";
  });
  channel.send("Go");
  await channel.settled();
  assert.deepEqual(results, ["Sent to Theory. The reply will arrive as your next message."]);
  assert.deepEqual(ran, ["Lead", "Theory", "Lead"]);
});

test("the layout decides who may be asked, and a full mesh lets a worker delegate to a worker", async () => {
  const errors: string[] = [];
  const star = harness(async (turn, channel) => {
    if (turn.member.name !== "Theory") return "ok";
    await channel.ask("Theory", "Numerics", "Run it.").catch((error: Error) => errors.push(error.message));
    return "done";
  });
  star.channel.send("@Theory\ngo");
  await star.channel.settled();
  assert.deepEqual(errors, ["Theory can't reach Numerics in this layout"]);

  const mesh = harness(
    async (turn, channel) => {
      if (turn.member.name === "Numerics") return "Converges at h=0.01.";
      return `Numerics: ${await channel.ask("Theory", "Numerics", "Run it.")}`;
    },
    { topology: { mode: "full", links: [] } },
  );
  mesh.channel.send("@Theory\ngo");
  await mesh.channel.settled();
  assert.deepEqual(mesh.ran, ["Theory", "Numerics"]);
  assert.ok(
    mesh.trace.events.some(
      (event) => event.agent === "Theory" && event.kind === "delegate" && event.to === "Numerics",
    ),
  );
});

test("asking back an agent that is waiting on you is refused, so the two cannot deadlock", async () => {
  const errors: string[] = [];
  const { channel } = harness(async (turn, channel) => {
    if (turn.member.name === "Lead") return channel.ask("Lead", "Theory", "Derive it.");
    await channel.ask("Theory", "Lead", "Which norm?").catch((error: Error) => errors.push(error.message));
    return "Used L2.";
  });
  channel.send("Go");
  await channel.settled();
  assert.deepEqual(errors, ["Lead is waiting on your answer. Put this in your reply instead."]);
});

test("parallel asks run at once and each caller gets its own reply", async () => {
  const { channel, lines } = harness(async (turn, channel) => {
    if (turn.member.name !== "Lead") return `${turn.member.name} done.`;
    const answers = await Promise.all([
      channel.ask("Lead", "Theory", "Part A."),
      channel.ask("Lead", "Numerics", "Part B."),
    ]);
    return answers.join(" ");
  });
  channel.send("Go");
  await channel.settled();
  assert.equal(lines().at(-1)?.text, "Theory done. Numerics done.");
});

test("inside a thread only its participants may be asked", async () => {
  const errors: string[] = [];
  const { channel } = harness(async (turn, channel) => {
    if (turn.member.name !== "Theory") return "ok";
    await channel.ask("Theory", "Lead", "Is this right?").catch((error: Error) => errors.push(error.message));
    return "checked";
  });
  channel.send("thread: bound check\n@Theory\nlook at it");
  await channel.settled();
  assert.deepEqual(errors, ["@Lead is not in this thread"]);
});

test("ask_agent is offered only to a channel member and forwards the caller's name", async () => {
  const listed = async (agent?: string) => {
    const reply = await replyToMcp({ id: 1, method: "tools/list" }, async () => [], agent);
    const result =
      reply && "result" in reply ? (reply.result as { tools: Array<{ name: string }> }) : undefined;
    return result?.tools.map((tool) => tool.name).includes("ask_agent");
  };
  assert.equal(await listed(), false);
  assert.equal(await listed("Lead"), true);

  let sent: unknown;
  const answer = await callChannelTool(
    "ask_agent",
    { to: "@Theory", message: " Derive it. ", done_when: "in NOTES.md", wait: false },
    async (method, params) => {
      assert.equal(method, "channel/ask");
      sent = params;
      return { answer: "queued" };
    },
    "Lead",
  );
  assert.equal(answer, "queued");
  assert.deepEqual(sent, {
    from: "Lead",
    to: ["Theory"],
    text: "Derive it.",
    doneWhen: "in NOTES.md",
    wait: false,
  });
  await assert.rejects(
    callChannelTool("ask_agent", { to: "Theory", message: "x" }, async () => ({})),
    /only for channel/,
  );
});

test("one ask_agent call fans out to several members and returns every reply", async () => {
  const { channel, lines } = harness(async (turn, channel) => {
    if (turn.member.name !== "Lead") return `${turn.member.name} agrees.`;
    return channel.ask("Lead", ["Theory", "Numerics", "Reviewer"], "React to the pitch.");
  });
  channel.send("Go");
  await channel.settled();
  const asks = channel.history().filter((message) => message.from === "Lead" && message.to !== "user");
  // One line per recipient, sharing an audience, so the chat shows one multi-recipient ask.
  assert.deepEqual(
    asks.map((message) => [message.to, message.audience]),
    ["Theory", "Numerics", "Reviewer"].map((name) => [name, ["Theory", "Numerics", "Reviewer"]]),
  );
  assert.equal(
    lines().at(-1)?.text,
    "Theory: Theory agrees.\n\nNumerics: Numerics agrees.\n\nReviewer: Reviewer agrees.",
  );
});

test("open_thread, close_thread, and read_thread work by id, and outsiders see only the stub", async () => {
  const prompts: Record<string, string[]> = {};
  let id = "";
  const { channel } = harness(async (turn, channel) => {
    const name = turn.member.name;
    prompts[name] = [...(prompts[name] ?? []), turn.prompt];
    if (name === "Numerics") return "Both pitches need a contact-force check.";
    if (name === "Reviewer") return "Agree, and add a timeout.";
    if (name === "Theory") return "ok";
    // Lead: open on the first turn, close once both replies are in.
    if (!id) {
      id = channel.startThread("Lead", "pitch review", ["Numerics", "Reviewer"], "React to the two pitches.");
      return "Opened the review.";
    }
    if ((prompts.Lead ?? []).join("\n").includes("add a timeout"))
      channel.endThread("Lead", "Build handover first.");
    return "noted";
  });
  channel.send("Review the pitches");
  await channel.settled();
  channel.send("@Theory\nwhat happened?");
  await channel.settled();

  const theory = (prompts.Theory ?? []).join("\n");
  assert.equal(theory.includes("contact-force"), false);
  assert.match(
    theory,
    new RegExp(
      `\\(thread ${id} "pitch review" · Lead, Numerics, Reviewer · closed · \\d+ messages\\) Build handover first\\.`,
    ),
  );
  const read = channel.readThread(id);
  assert.match(read, /Numerics to Lead: Both pitches need a contact-force check\./);
  assert.match(read, /Summary: Build handover first\./);
  assert.throws(() => channel.startThread("Theory", "side", ["Numerics"], "hi"), /Only the coordinator/);
  assert.throws(() => channel.endThread("Lead", "again"), /no open thread/);
});

test("the user and the coordinator rename a thread, the user removes members, and the opener stays", async () => {
  const { channel } = harness(async () => "ok");
  const id = channel.startThread("Lead", "pitch review", ["Numerics", "Reviewer"], "Look at the pitches.");
  await channel.settled();

  channel.editThread("user", id, { topic: "Pitch check" });
  channel.editThread("Lead", id, { topic: "Pitch check v2" });
  channel.editThread("user", id, { remove: ["Reviewer"] });
  const thread = foldThreads(channel.history()).find((item) => item.id === id);
  assert.equal(thread?.topic, "Pitch check v2");
  assert.deepEqual(thread?.participants, ["Lead", "Numerics"]);

  assert.throws(
    () => channel.editThread("Numerics", id, { topic: "mine" }),
    /Only the coordinator or the user/,
  );
  assert.throws(() => channel.editThread("user", id, { remove: ["Lead"] }), /opened the thread/);
  assert.throws(() => channel.editThread("user", id, { remove: ["Theory"] }), /not in the thread/);
  assert.throws(() => channel.editThread("user", id, { topic: "Pitch check v2" }), /Nothing to change/);
});

test("a changed rules file reaches a running session on its next turn", async () => {
  let rules = "Old rules.";
  const prompts: string[] = [];
  const { channel } = harness(
    async (turn) => {
      prompts.push(turn.prompt);
      return "ok";
    },
    { readRules: async () => rules },
  );
  channel.send("one");
  await channel.settled();
  channel.send("two");
  await channel.settled();
  rules = "New rules: use open_thread.";
  channel.send("three");
  await channel.settled();
  assert.match(prompts[0] ?? "", /Old rules\./);
  assert.equal((prompts[1] ?? "").includes("rules"), false);
  assert.match(
    prompts[2] ?? "",
    /^Channel rules \(updated, these replace the earlier ones\)\nNew rules: use open_thread\./,
  );
});
