import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelMessage } from "../protocol.js";
import { Trace } from "../trace.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { rosterFromConfig } from "./roster.js";
import { foldThreads, parseThreadDirectives } from "./threads.js";

// Echo-style channel: `script` plays each member's reply, so no model or key is involved.
function threadChannel(script: (turn: ChannelTurn) => string, opened?: ChannelMessage[]) {
  const prompts: Array<{ name: string; prompt: string; thread?: string }> = [];
  const closed: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => "",
    cwd: async () => "/project",
    run: async (turn) => {
      prompts.push({ name: turn.member.name, prompt: turn.prompt, thread: turn.thread });
      return script(turn);
    },
    emit: () => {},
    onThreadClosed: (id) => closed.push(id),
    opened,
    now: () => 0,
  });
  return { channel, prompts, closed };
}

const ran = (prompts: Array<{ name: string }>) => prompts.map((turn) => turn.name);

test("thread lines are read from a line start, and the summary runs to the end", () => {
  assert.deepEqual(parseThreadDirectives("thread: branch review\n@A\ncheck it"), {
    open: "branch review",
    rest: "@A\ncheck it",
  });
  assert.deepEqual(parseThreadDirectives("looks good\nthread-done: all merged\nsecond line"), {
    open: undefined,
    close: "all merged\nsecond line",
    rest: "looks good",
  });
  // Mid-line text and a bare `thread:` are ordinary text.
  assert.deepEqual(parseThreadDirectives("see thread: x\nthread:"), {
    open: undefined,
    rest: "see thread: x\nthread:",
  });
});

test("the coordinator opens a thread, participants talk inside it, and a summary closes it", async () => {
  const { channel, prompts } = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go")) {
      return "thread: unpushed branches review\n@Numerics @Reviewer\nList unpushed branches.";
    }
    if (member.name === "Numerics") return "@Reviewer\nthree branches, which are stale?";
    if (member.name === "Reviewer" && prompt.includes("which are stale?")) return "two are stale";
    if (member.name === "Reviewer") return "waiting on Numerics";
    if (member.name === "Lead" && prompt.includes("two are stale")) return "thread-done: two stale, one live";
    return "noted";
  });
  channel.send("go");
  await channel.settled();

  const [thread] = foldThreads(channel.history());
  assert.equal(thread?.topic, "unpushed branches review");
  assert.deepEqual(thread?.participants, ["Lead", "Numerics", "Reviewer"]);
  assert.equal(thread?.status, "closed");
  assert.equal(thread?.summary, "two stale, one live");
  // Two asks, Numerics to Reviewer, two Reviewer replies, and Lead's note after the first one.
  assert.equal(thread?.messages, 6);
  // Theory never ran: the thread did not wake anyone outside it.
  assert.equal(ran(prompts).includes("Theory"), false);
  // A thread session's first prompt says which thread it is.
  assert.match(
    prompts.find((turn) => turn.name === "Reviewer")?.prompt ?? "",
    /You are working inside this thread: thread unpushed "unpushed branches review"/,
  );
});

test("non-participants see only the thread stub and its summary, never its lines", async () => {
  const { channel, prompts } = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go")) return "thread: private\n@Numerics\nsecret plan";
    if (member.name === "Numerics") return "done";
    if (member.name === "Lead" && prompt.includes("done")) return "thread-done: plan agreed";
    return "ok";
  });
  channel.send("go");
  await channel.settled();
  channel.send("@Theory\nwhat did I miss?");
  await channel.settled();

  const theory = prompts
    .filter((turn) => turn.name === "Theory")
    .map((turn) => turn.prompt)
    .join("\n");
  assert.equal(theory.includes("secret plan"), false);
  // The stub names the thread by id, so read_thread can fetch it later.
  assert.match(theory, /\(thread private "private" · Lead, Numerics · closed · 2 messages\) plan agreed/);
  assert.match(theory, /\(thread (private) "private" · Lead, Numerics · .*\) Opened\. read_thread\("\1"\)/);
});

test("a thread participant may not name someone outside it", async () => {
  const { channel, prompts } = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go")) return "thread: pair\n@Numerics\nhi";
    if (member.name === "Numerics") return "@Theory\ncan you help?";
    return "ok";
  });
  channel.send("go");
  await channel.settled();
  assert.equal(ran(prompts).includes("Theory"), false);
  assert.equal(
    channel.history().some((message) => message.text === "@Theory is not in this thread"),
    true,
  );
});

test("the user opens and closes a thread, and the coordinator is not run", async () => {
  const { channel, prompts } = threadChannel(({ member }) => `${member.name} here`);
  channel.send("thread: sanity check\n@Theory @Numerics\nsay hi");
  await channel.settled();
  assert.deepEqual(ran(prompts).sort(), ["Numerics", "Theory"]);

  const [open] = foldThreads(channel.history());
  assert.equal(open?.opener, "user");
  assert.equal(open?.status, "open");
  assert.equal(open?.messages, 4);

  channel.send("thread-done: both fine");
  await channel.settled();
  assert.equal(foldThreads(channel.history())[0]?.summary, "both fine");
  assert.deepEqual(ran(prompts).sort(), ["Numerics", "Theory"]);
});

test("a thread is rebuilt from the transcript after a restart", async () => {
  const first = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go")) return "thread: replay\n@Numerics\nhi";
    return "back";
  });
  first.channel.send("go");
  await first.channel.settled();
  const history = first.channel.history();
  const reopened = threadChannel(() => "x", history);
  assert.deepEqual(foldThreads(reopened.channel.history()), foldThreads(history));
  assert.equal(foldThreads(history)[0]?.status, "open");
});

test("the user posts in an open thread: no @ reaches every participant, and their replies come back to the user there", async () => {
  const { channel, prompts } = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go"))
      return "thread: fit review\n@Numerics\ncheck the fit";
    if (member.name === "Numerics" && prompt.includes("check the fit")) return "fit is fine";
    if (prompt.includes("tails")) return `${member.name} says the tails are fine`;
    return "";
  });
  channel.send("go");
  await channel.settled();
  const id = foldThreads(channel.history())[0]?.id ?? "";

  channel.send("what about the tails?", [], id);
  await channel.settled();
  const answers = channel.history().filter((line) => line.text.endsWith("the tails are fine"));
  assert.deepEqual(
    answers.map((line) => [line.from, line.to, line.thread]),
    [
      ["Lead", "user", id],
      ["Numerics", "user", id],
    ],
  );

  // `@` picks participants. An outsider gets a notice in the thread and is not run.
  const before = prompts.length;
  channel.send("@Numerics @Theory\nand the tails again?", [], id);
  await channel.settled();
  assert.deepEqual(ran(prompts.slice(before)), ["Numerics"]);
  assert.ok(
    channel.history().some((line) => line.text === "@Theory is not in this thread" && line.thread === id),
  );

  channel.send("thread-done: the fit and its tails hold", [], id);
  const [thread] = foldThreads(channel.history());
  assert.equal(thread?.status, "closed");
  assert.equal(thread?.summary, "the fit and its tails hold");
  assert.throws(() => channel.send("one more", [], id), /closed/);
});

const openLine = (id: string, topic: string): ChannelMessage => ({
  id: `o-${id}`,
  from: "Lead",
  to: "user",
  kind: "thread",
  threadStatus: "open",
  thread: id,
  text: topic,
  time: 5,
});

test("a thread id is readable, a second topic gets a new one, and an old numeric id still loads", async () => {
  const { channel } = threadChannel(() => "ok");
  const first = channel.startThread("Lead", "Damping study", ["Numerics"], "go");
  const second = channel.startThread("Lead", "Damping study", ["Numerics"], "again");
  assert.equal(first, "damping");
  assert.notEqual(second, first);
  assert.match(second, /^[a-z][a-z0-9-]*$/);
  assert.equal(channel.startThread("Lead", "Fit", ["Numerics"], "go", { id: "my-fit" }), "my-fit");
  assert.throws(
    () => channel.startThread("Lead", "Fit again", ["Numerics"], "go", { id: "my-fit" }),
    /taken/,
  );
  await channel.settled();

  const legacy = [openLine("7", "Old thread")];
  assert.equal(foldThreads(legacy)[0]?.id, "7");
  const reopened = threadChannel(() => "ok", legacy);
  assert.match(reopened.channel.readThread("7"), /^thread 7 "Old thread"/);
});

test("last is the newest line, and list_threads and read_thread(tail) return stubs and the end of a thread", async () => {
  const { channel } = threadChannel(() => "ok");
  const id = channel.startThread("Lead", "Fit check", ["Numerics"], "first line");
  await channel.settled();
  channel.send("second line", [], id);
  channel.send("third line", [], id);
  await channel.settled();
  const [thread] = foldThreads(channel.history());
  assert.equal(thread?.last, 0);
  assert.match(
    channel.listThreads("open"),
    /^thread fit "Fit check" · Lead, Numerics · open · \d+ messages$/,
  );
  assert.equal(channel.listThreads("closed"), "No threads.");
  const tail = channel.readThread(id, 2);
  assert.equal(tail.includes("first line"), false);
  // The stub, then only the last two lines.
  assert.equal(tail.split("\n\n").length, 3);
});

test("#id adds the thread stub and summary under a message, and #175 or an unknown id adds nothing", async () => {
  const { channel, prompts } = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go")) return "thread: damping\n@Numerics\nrun it";
    if (member.name === "Lead" && prompt.includes("finish")) return "thread-done: stable under 2/g";
    return "ok";
  });
  channel.send("go");
  await channel.settled();
  channel.send("finish");
  await channel.settled();
  channel.send("@Theory\nsee #damping, PR #175 and #e6e6e6");
  await channel.settled();
  const theory = prompts.filter((turn) => turn.name === "Theory").at(-1)?.prompt ?? "";
  assert.match(
    theory,
    /Threads referenced with # in these messages[^\n]*\n- #damping: thread damping "damping"/,
  );
  assert.match(theory, /Summary: stable under 2\/g/);
  assert.equal((theory.match(/^- #/gm) ?? []).length, 1);
});

test("a thread cannot open another thread", async () => {
  const errors: string[] = [];
  const { channel } = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go")) {
      channel.startThread("Lead", "outer", ["Numerics"], "hi");
      return "ok";
    }
    // Numerics' reply wakes Lead inside the thread.
    if (member.name === "Lead") {
      try {
        channel.startThread("Lead", "inner", ["Numerics"], "hi");
      } catch (error) {
        errors.push((error as Error).message);
      }
    }
    return "reply";
  });
  channel.send("go");
  await channel.settled();
  assert.match(errors[0] ?? "", /cannot open another thread/);
  assert.equal(foldThreads(channel.history()).length, 1);
});

// Two threads that share Numerics, and a main-channel line, each with a marker word.
async function twoThreads() {
  const made = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("start both")) {
      made.channel.startThread("Lead", "alpha work", ["Numerics"], "ALPHA-BRIEF");
      made.channel.startThread("Lead", "beta work", ["Numerics", "Reviewer"], "BETA-BRIEF");
      return "Started #alpha and #beta.";
    }
    return "ok";
  });
  made.channel.send("start both MAIN-LINE");
  await made.channel.settled();
  return made;
}

test("a thread's lines reach only its own session: not the main one, not another thread's", async () => {
  const { prompts } = await twoThreads();
  const numerics = (thread?: string) =>
    prompts
      .filter((turn) => turn.name === "Numerics" && turn.thread === thread)
      .map((turn) => turn.prompt)
      .join("\n");
  assert.match(numerics("alpha"), /ALPHA-BRIEF/);
  assert.equal(numerics("alpha").includes("BETA-BRIEF"), false);
  assert.match(numerics("beta"), /BETA-BRIEF/);
  assert.equal(numerics("beta").includes("ALPHA-BRIEF"), false);
  // A thread session never carries the main channel's lines.
  assert.equal(numerics("alpha").includes("MAIN-LINE"), false);
  // Numerics has no main-channel turn here, and Reviewer only ever ran in beta.
  assert.equal(
    prompts.some((turn) => turn.name === "Numerics" && turn.thread === undefined),
    false,
  );
  assert.deepEqual(
    new Set(prompts.filter((turn) => turn.name === "Reviewer").map((turn) => turn.thread)),
    new Set(["beta"]),
  );
});

test("after working in a thread, an agent's main session has only the stub", async () => {
  const { channel, prompts } = await twoThreads();
  channel.send("@Numerics\nwhat are you on?");
  await channel.settled();
  const main = prompts.filter((turn) => turn.name === "Numerics" && turn.thread === undefined).at(-1);
  assert.match(main?.prompt ?? "", /\(thread alpha "alpha work" · Lead, Numerics · open/);
  assert.equal((main?.prompt ?? "").includes("ALPHA-BRIEF"), false);
  assert.equal((main?.prompt ?? "").includes("BETA-BRIEF"), false);
});

test("the lead's main reply is not folded into status while its thread works", async () => {
  const { channel } = await twoThreads();
  const reply = channel.history().find((line) => line.text === "Started #alpha and #beta.");
  assert.equal(reply?.kind, "say");
});

test("a thread's session ends with the thread", async () => {
  const { channel, closed } = await twoThreads();
  channel.endThread("Lead", "alpha is done", "alpha");
  assert.deepEqual(closed, ["alpha"]);
  assert.equal(foldThreads(channel.history()).find((thread) => thread.id === "alpha")?.status, "closed");
});

test("a restart reloads only the thread being worked in", async () => {
  const first = await twoThreads();
  const history = first.channel.history();
  const restarted = threadChannel(() => "ok", history);
  restarted.channel.send("STEER-ALPHA", [], "alpha");
  await restarted.channel.settled();
  const turn = restarted.prompts.find((item) => item.name === "Numerics" && item.thread === "alpha");
  assert.match(turn?.prompt ?? "", /ALPHA-BRIEF/);
  assert.match(turn?.prompt ?? "", /STEER-ALPHA/);
  for (const other of ["BETA-BRIEF", "MAIN-LINE"]) assert.equal((turn?.prompt ?? "").includes(other), false);
});

test("the user and the lead add members to an open thread, and a new member reads the thread in its own session", async () => {
  const { channel, prompts } = threadChannel(({ member, prompt }) => {
    if (member.name === "Lead" && prompt.includes("go")) {
      channel.startThread("Lead", "Fit check", ["Numerics"], "FIT-BRIEF");
      return "ok";
    }
    return "ok";
  });
  channel.send("go");
  await channel.settled();
  // The user adds Reviewer. Nobody is woken, and Theory cannot speak in the thread yet.
  assert.deepEqual(channel.inviteToThread("user", "fit", ["Reviewer"]), ["Reviewer"]);
  assert.deepEqual(foldThreads(channel.history())[0]?.participants, ["Lead", "Numerics", "Reviewer"]);
  assert.equal(
    prompts.some((turn) => turn.name === "Reviewer"),
    false,
  );
  assert.throws(() => channel.inviteToThread("user", "fit", ["Reviewer"]), /Already in the thread/);
  assert.throws(() => channel.inviteToThread("Numerics", "fit", ["Theory"]), /Only the coordinator/);

  // The lead adds Theory with a message. Theory runs in the thread and sees its earlier lines.
  channel.inviteToThread("Lead", "fit", ["Theory"], "Check the bound.");
  await channel.settled();
  const theory = prompts.find((turn) => turn.name === "Theory");
  assert.equal(theory?.thread, "fit");
  assert.match(theory?.prompt ?? "", /FIT-BRIEF[\s\S]*Check the bound\./);

  // The user's next line can name the new member.
  channel.send("@Reviewer\nplease look", [], "fit");
  await channel.settled();
  assert.equal(
    prompts.some((turn) => turn.name === "Reviewer" && turn.thread === "fit"),
    true,
  );
  // A closed thread takes no invites.
  channel.endThread("Lead", "done");
  assert.throws(() => channel.inviteToThread("user", "fit", ["Theory"]), /closed/);
});
