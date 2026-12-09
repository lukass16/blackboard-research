import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { appendFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { parse } from "smol-toml";
import type { ProjectConfig } from "../project.js";
import type { ChannelEvent, ChannelMessage, RosterMember } from "../protocol.js";
import { ensureRootCommit, openRepo } from "../research/git.js";
import { Trace } from "../trace.js";
import { Channel, type ChannelTurn } from "./engine.js";
import { appendChannel, CHANNEL_LOG, loadChannel } from "./log.js";
import { rosterFromConfig } from "./roster.js";
import { foldThreads } from "./threads.js";
import { ensureAgentWorktree } from "./worktrees.js";

const notes = "gamma is 0.2";

function harness(
  run: (turn: ChannelTurn) => Promise<string>,
  rules?: string,
  files?: { rules: string; profileDir?: string },
  profileText?: (agent: string) => Promise<string>,
) {
  const trace = new Trace();
  const events: ChannelEvent[] = [];
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace,
    readSummary: async () => notes,
    readRules: async () => rules,
    files,
    cwd: async (member) => (member.coordinator ? "/project" : `/wt/${member.name}`),
    run: async (turn) => {
      prompts.push(`${turn.member.name}\n${turn.prompt}\n${turn.cwd}`);
      return run(turn);
    },
    emit: (event) => events.push(event),
    now: () => 0,
    profileText,
  });
  return { channel, trace, events, prompts };
}

function ran(prompts: string[]) {
  return prompts.map((prompt) => prompt.slice(0, prompt.indexOf("\n")));
}

test("the default roster is Lead, Theory, Numerics, Reviewer, and Checker, with one coordinator", () => {
  const roster = rosterFromConfig({});
  assert.deepEqual(
    roster.map((member) => [member.name, member.harness, member.coordinator]),
    [
      ["Lead", "claude-code", true],
      ["Theory", "codex", false],
      ["Numerics", "claude-code", false],
      ["Reviewer", "codex", false],
      ["Checker", "claude-code", false],
    ],
  );
});

test("[[agent]] sets the roster and rejects a second coordinator or an unknown harness", () => {
  const config = parse(`
[[agent]]
name = "Lead"
role = "Coordinator"
harness = "claude-code"
color = "#fff"
coordinator = true

[[agent]]
name = "Theory"
harness = "codex"
`) as ProjectConfig;
  assert.deepEqual(
    rosterFromConfig(config).map((member) => [member.name, member.role, member.harness, member.coordinator]),
    [
      ["Lead", "Coordinator", "claude-code", true],
      ["Theory", "Theory", "codex", false],
    ],
  );

  const two = parse(`
[[agent]]
name = "A"
harness = "opencode"
coordinator = true
[[agent]]
name = "B"
harness = "opencode"
coordinator = true
`) as ProjectConfig;
  assert.throws(() => rosterFromConfig(two), /exactly one coordinator/);
  assert.throws(() => rosterFromConfig({ agent: [{ name: "A", harness: "gpt" }] }), /harness must be/);
});

test("a user message runs only the agents it names", async () => {
  const theory = harness(async () => "ok");
  theory.channel.send("@Theory\nwhat's up?");
  await theory.channel.settled();
  assert.deepEqual(ran(theory.prompts), ["Theory"]);

  const both = harness(async () => "ok");
  both.channel.send("@Theory\nwhat's up?\n@Numerics\nwhat's up?");
  await both.channel.settled();
  assert.deepEqual(ran(both.prompts).slice().sort(), ["Numerics", "Theory"]);

  const lead = harness(async () => "ok");
  lead.channel.send("what's up?");
  await lead.channel.settled();
  assert.deepEqual(ran(lead.prompts), ["Lead"]);

  // A mid-line @Lead is prose. It does not start the coordinator.
  const quiet = harness(async () => "all good, tell @Lead later");
  quiet.channel.send("@Theory\nwhat's up?");
  await quiet.channel.settled();
  assert.deepEqual(ran(quiet.prompts), ["Theory"]);
  assert.equal(quiet.channel.history().find((message) => message.from === "Theory")?.to, "user");

  const called = harness(async (turn) => (turn.member.name === "Theory" ? "@Lead\nneed a look" : "on it"));
  called.channel.send("@Theory\nwhat's up?");
  await called.channel.settled();
  assert.deepEqual(ran(called.prompts), ["Theory", "Lead"]);
});

test("a user message with no mention runs the coordinator, and a mid-line @ does not", async () => {
  const { channel, prompts } = harness(async () => "done");
  channel.send("ask @Theory later");
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Lead"]);
  assert.equal(prompts[0]?.includes("/project"), true);
  assert.equal(prompts[0]?.includes("ask @Theory later"), true);
  assert.equal(prompts[0]?.includes("You are Lead (Coordinator). You are the coordinator."), true);
});

test("a line-start @worker runs that worker under the coordinator, and the worker does not see other tasks", async () => {
  const { channel, trace, prompts } = harness(async () => "ok");
  channel.send("@Theory\nalpha\n@Numerics\nbeta secret");
  await channel.settled();

  assert.deepEqual(ran(prompts).slice(0, 2).sort(), ["Numerics", "Theory"]);
  const theory = prompts.find((prompt) => prompt.startsWith("Theory\n"));
  const numerics = prompts.find((prompt) => prompt.startsWith("Numerics\n"));
  assert.equal(
    theory,
    "Theory\nYou are Theory (Theory). Coordinator: Lead.\nYou may address: @Lead.\n\nProject summary\ngamma is 0.2\n\nuser: alpha\n/wt/Theory",
  );
  assert.equal(numerics?.includes("You are Numerics (Numerics). Coordinator: Lead."), true);
  assert.equal(numerics?.includes("beta secret"), true);
  assert.equal(numerics?.includes("alpha"), false);
  assert.equal(theory?.includes("/wt/Theory"), true);

  // The worker's turn is parented: delegate while Lead's turn is open, then Lead stops, then Theory starts.
  const spine = trace.events
    .filter((event) => event.kind === "prompt" || event.kind === "stop" || event.kind === "delegate")
    .map((event) =>
      event.kind === "delegate" ? `delegate ${event.agent}->${event.to}` : `${event.kind} ${event.agent}`,
    );
  assert.deepEqual(spine.slice(0, 4), [
    "prompt Lead",
    "delegate Lead->Theory",
    "delegate Lead->Numerics",
    "stop Lead",
  ]);
  assert.equal(spine.includes("prompt Theory"), true);
  // The user opened both turns, so the replies stay with the user and Lead's harness does not run.
  assert.equal(ran(prompts).includes("Lead"), false);
  assert.deepEqual(
    channel
      .history()
      .filter((message) => message.from !== "user")
      .map((message) => `${message.from}->${message.to}:${message.kind}:${message.text}`)
      .sort(),
    ["Numerics->user:say:ok", "Theory->user:say:ok"],
  );
});

test("the coordinator's @worker is a task and is delegated before the coordinator turn stops", async () => {
  let tasked = false;
  const { channel, trace } = harness(async (turn) => {
    if (turn.member.name === "Lead" && !tasked) {
      tasked = true;
      return "On it.\n@Theory\nDerive the bound.\ndone-when: NOTES.md states it.";
    }
    return "The bound holds.";
  });
  channel.send("look at the bound");
  await channel.settled();

  const task = channel.history().find((message) => message.to === "Theory");
  assert.deepEqual(
    task && { from: task.from, to: task.to, kind: task.kind, text: task.text, doneWhen: task.doneWhen },
    {
      from: "Lead",
      to: "Theory",
      kind: "task",
      text: "Derive the bound.",
      doneWhen: "NOTES.md states it.",
    },
  );
  const spine = trace.events
    .filter((event) => event.kind === "delegate" || (event.kind === "stop" && event.agent === "Lead"))
    .map((event) => (event.kind === "delegate" ? `delegate ${event.agent}->${event.to}` : "stop Lead"));
  assert.deepEqual(spine.slice(0, 2), ["delegate Lead->Theory", "stop Lead"]);
  const report = channel.history().find((message) => message.from === "Theory");
  assert.equal(report?.to, "Lead");
  assert.equal(report?.kind, "report");
  assert.equal(report?.text, "The bound holds.");
  assert.equal(
    channel
      .history()
      .some(
        (message) => message.from === "Lead" && message.to === "user" && message.text === "The bound holds.",
      ),
    true,
  );
});

test("a coordinator's words before an @ reach the user, and the @ is still the task", async () => {
  let lead = 0;
  const { channel } = harness(async (turn) => {
    if (turn.member.name !== "Lead") return "The bound holds.";
    lead += 1;
    return lead === 1
      ? "Five questions.\n1. Who owns it?\n@Theory\nDerive the bound.\ndone-when: NOTES.md states it."
      : "\u200b";
  });
  channel.send("look");
  await channel.settled();
  const says = channel
    .history()
    .filter((message) => message.from === "Lead" && message.to === "user" && message.kind === "say")
    .map((message) => message.text);
  assert.deepEqual(says, ["Five questions.\n1. Who owns it?"]);
  const task = channel.history().find((message) => message.to === "Theory");
  assert.equal(task?.kind, "task");
  assert.equal(task?.text, "Derive the bound.");
  assert.equal(channel.userRequestOpen(), false);
});

test("a reply that is only invisible characters is not posted", async () => {
  const { channel } = harness(async () => "\u200b\u200c\u2060\ufeff");
  channel.send("look");
  await channel.settled();
  assert.equal(
    channel.history().some((message) => message.from === "Lead"),
    false,
  );
  assert.equal(channel.userRequestOpen(), true);
});

test("the profile path is named only when that agent's file exists", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-profile-prompt-"));
  try {
    const profileDir = path.join(dir, "profiles");
    await mkdir(profileDir);
    await writeFile(path.join(profileDir, "Theory.md"), "body\n");
    const { channel, prompts } = harness(async () => "ok", undefined, {
      rules: "/project/.lilac/rules/SKILL.md",
      profileDir,
    });
    channel.send("@Theory\ncheck\n@Numerics\ncheck");
    await channel.settled();
    const theory = prompts.find((prompt) => prompt.startsWith("Theory\n")) ?? "";
    const numerics = prompts.find((prompt) => prompt.startsWith("Numerics\n")) ?? "";
    assert.equal(theory.includes(`Profile: ${path.join(profileDir, "Theory.md")}`), true);
    assert.equal(numerics.includes("Profile:"), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a user-addressed worker replies to the user, and the coordinator reads it on a later turn", async () => {
  const { channel, prompts, events } = harness(async (turn) => {
    if (turn.member.name === "Theory") return "the bound holds";
    return "noted";
  });
  channel.send("@Theory\ncheck the bound");
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Theory"]);
  const reply = channel.history().find((message) => message.from === "Theory");
  assert.deepEqual(reply && { to: reply.to, kind: reply.kind, text: reply.text }, {
    to: "user",
    kind: "say",
    text: "the bound holds",
  });
  assert.equal(
    events.some((event) => event.kind === "hop" || event.kind === "queue"),
    false,
  );

  channel.send("what did theory say");
  await channel.settled();
  const lead = prompts.find((prompt) => prompt.startsWith("Lead\n")) ?? "";
  assert.equal(lead.includes("user: check the bound"), true);
  assert.equal(lead.includes("Theory: the bound holds"), true);
  assert.equal(ran(prompts).filter((name) => name === "Lead").length, 1);
});

test("a user-addressed worker's question is a say to the user", async () => {
  const { channel, prompts } = harness(async () => "Is gamma known?");
  channel.send("@Theory\ncheck");
  await channel.settled();
  const reply = channel.history().find((message) => message.from === "Theory");
  assert.equal(reply?.kind, "say");
  assert.equal(reply?.to, "user");
  assert.equal(reply?.text, "Is gamma known?");
  assert.equal(ran(prompts).includes("Lead"), false);
});

test("a user-addressed worker cannot message another worker, and the reply goes to the user", async () => {
  const { channel, prompts } = harness(async (turn) => {
    if (turn.member.name === "Theory") return "@Numerics\nnope";
    return "seen";
  });
  channel.send("@Theory\ncheck");
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Theory"]);
  const reply = channel.history().find((message) => message.from === "Theory");
  assert.deepEqual(reply && { to: reply.to, kind: reply.kind, text: reply.text }, {
    to: "user",
    kind: "say",
    text: "@Numerics\nnope",
  });
});

test("a delegated worker cannot message another worker, and the reply returns to the coordinator", async () => {
  const { channel, prompts } = harness(async (turn) => {
    if (turn.member.name === "Lead" && turn.prompt.includes("user: go")) return "@Theory\nlook";
    if (turn.member.name === "Theory") return "@Numerics\nnope";
    return "seen";
  });
  channel.send("go");
  await channel.settled();
  assert.equal(ran(prompts).includes("Numerics"), false);
  const report = channel.history().find((message) => message.from === "Theory");
  assert.deepEqual(report && { to: report.to, kind: report.kind, text: report.text }, {
    to: "Lead",
    kind: "report",
    text: "@Numerics\nnope",
  });
  assert.equal(
    prompts.some((prompt) => prompt.startsWith("Lead\n") && prompt.includes("Theory: @Numerics\nnope")),
    true,
  );
});

test("a worker question to the coordinator is a question", async () => {
  const { channel, prompts } = harness(async (turn) => {
    if (turn.member.name === "Theory") return "@Lead\nIs gamma known?";
    return "no";
  });
  channel.send("@Theory\ncheck");
  await channel.settled();
  const question = channel.history().find((message) => message.from === "Theory");
  assert.equal(question?.kind, "question");
  assert.equal(question?.to, "Lead");
  assert.equal(question?.text, "@Lead\nIs gamma known?");
  assert.equal(ran(prompts).includes("Lead"), true);
  assert.equal(
    channel.history().some((message) => message.from === "Theory" && message.to === "user"),
    false,
  );
});

test("a mention for a busy agent waits, then runs", async () => {
  let release: () => void = () => {};
  let started: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const working = new Promise<void>((resolve) => {
    started = resolve;
  });
  const { channel, events, prompts } = harness(async (turn) => {
    if (turn.prompt.includes("user: first")) {
      started();
      await gate;
    }
    return "ok";
  });
  channel.send("first");
  await working;
  channel.send("second");
  assert.equal(
    events.some((event) => event.kind === "queue" && event.agent === "Lead" && event.waiting === 1),
    true,
  );
  assert.deepEqual(ran(prompts), ["Lead"]);
  release();
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Lead", "Lead"]);
  assert.equal(prompts[1]?.includes("user: second"), true);
  assert.equal(prompts[1]?.includes("user: first"), false);
  assert.equal(prompts[1]?.includes("You are Lead"), false);
});

test("two mentioned workers run at the same time", async () => {
  let release: () => void = () => {};
  let both: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered = 0;
  const together = new Promise<void>((resolve) => {
    both = resolve;
  });
  const { channel } = harness(async (turn) => {
    if (turn.member.name === "Theory" || turn.member.name === "Numerics") {
      entered += 1;
      if (entered === 2) both();
      await gate;
    }
    return "ok";
  });
  channel.send("@Theory\none\n@Numerics\ntwo");
  await together;
  release();
  await channel.settled();
  assert.equal(entered, 2);
});

test("the twelfth agent hop is delivered and the next one waits for the user", async () => {
  const { channel, events, prompts } = harness(async (turn) => {
    if (turn.member.name === "Lead") return "@Theory\nagain";
    return "@Lead\nagain";
  });
  channel.send("go");
  await channel.settled();
  assert.equal(ran(prompts).filter((name) => name === "Theory").length, 6);
  assert.equal(ran(prompts).filter((name) => name === "Lead").length, 7);
  assert.equal(
    channel.history().some((message) => message.kind === "notice" && message.text === "waiting for you"),
    true,
  );
  const capped = events.find((event) => event.kind === "hop" && event.waiting);
  assert.deepEqual(capped, { kind: "hop", hops: 12, cap: 12, waiting: true });
  const theoryPrompts = prompts.filter((prompt) => prompt.startsWith("Theory\n"));
  assert.equal(theoryPrompts[0]?.includes("You are Theory (Theory). Coordinator: Lead."), true);
  assert.equal(
    theoryPrompts
      .slice(1)
      .some((prompt) => prompt.includes("You are Theory") || prompt.includes("Project summary")),
    false,
  );
  const second = theoryPrompts[1] ?? "";
  const body = second.slice(second.indexOf("\n") + 1, second.lastIndexOf("\n"));
  assert.equal(body.split("Lead: again").length - 1, 1);
});

test("a worker gets a worktree on agent/<name>, and a second call reuses it", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-"));
  try {
    await writeFile(path.join(dir, "NOTES.md"), "notes\n");
    const repo = await openRepo(dir);
    await ensureRootCommit(repo, "init");
    const dest = await ensureAgentWorktree(repo, "Theory");
    const again = await ensureAgentWorktree(repo, "Theory");
    const root = await realpath(dir);
    assert.equal(await realpath(dest), path.join(root, ".lilac", "worktrees", "agents", "theory"));
    assert.equal(await realpath(again), await realpath(dest));
    const exec = promisify(execFile);
    const { stdout } = await exec("git", ["-C", dir, "branch", "--list", "agent/theory"]);
    assert.match(stdout, /agent\/theory/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rules are in each member's first prompt, and a later prompt is only the new message", async () => {
  const { channel, prompts } = harness(async (turn) => {
    if (turn.member.name === "Lead" && turn.prompt.includes("user: go")) return "@Theory\nonce";
    return "ok";
  }, "Keep the bound in NOTES.md.");
  channel.send("go");
  await channel.settled();
  const theory = prompts.find((prompt) => prompt.startsWith("Theory\n"));
  const lead = prompts.find((prompt) => prompt.startsWith("Lead\n"));
  assert.equal(lead?.includes("You are Lead (Coordinator). You are the coordinator."), true);
  assert.equal(lead?.includes("Keep the bound in NOTES.md."), true);
  assert.equal(theory?.includes("You are Theory (Theory). Coordinator: Lead."), true);
  assert.equal(theory?.includes("Keep the bound in NOTES.md."), true);
  assert.equal(theory?.includes("Project summary\ngamma is 0.2"), true);
  const later = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
  assert.equal(later.includes("Keep the bound in NOTES.md."), false);
  assert.equal(later.includes("user: go"), false);
  assert.equal(later.includes("Theory: ok"), true);
});

test("a changed profile rebuilds the next prompt as a fresh session, then later prompts stay short", async () => {
  let text = "";
  const { channel, prompts } = harness(
    async () => "ok",
    "Be brief.",
    undefined,
    async () => text,
  );
  channel.send("go");
  await channel.settled();
  text = "never use em dashes, instead use en dashes -";
  channel.send("again");
  await channel.settled();
  const again = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
  assert.equal(again.includes("You are Lead (Coordinator). You are the coordinator."), true);
  assert.equal(again.includes("user: go"), true);
  assert.equal(again.includes("user: again"), true);
  channel.send("third");
  await channel.settled();
  const third = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
  assert.equal(third.includes("You are Lead"), false);
  assert.equal(third.includes("user: third"), true);
  assert.equal(third.includes("user: again"), false);
});

test("the first prompt names the shared files by absolute path, and a later one skips the member's own replies", async () => {
  const { channel, prompts } = harness(
    async (turn) => {
      if (turn.member.name === "Lead" && turn.prompt.includes("user: go")) return "@Theory\nonce";
      return "ok";
    },
    undefined,
    {
      rules: "/project/.lilac/rules/SKILL.md",
      profileDir: "/project/.lilac/profiles",
    },
  );
  channel.send("go");
  await channel.settled();
  const theory = prompts.find((prompt) => prompt.startsWith("Theory\n")) ?? "";
  assert.equal(theory.includes("NOTES.md"), false);
  assert.equal(theory.includes("Rules: /project/.lilac/rules/SKILL.md"), true);
  // The directory is named, but Theory.md is not on disk, so the prompt does not advertise it.
  assert.equal(theory.includes("Profile:"), false);
  const later = prompts.filter((prompt) => prompt.startsWith("Lead\n")).at(-1) ?? "";
  assert.equal(later.includes("Theory: ok"), true);
  assert.equal(later.includes("Lead:"), false);
});

test("the transcript is appended to .lilac/channel.jsonl and reloaded past a torn line", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-log-"));
  try {
    const open = (opened?: Awaited<ReturnType<typeof loadChannel>>) =>
      new Channel({
        roster: rosterFromConfig({}),
        trace: new Trace(),
        readSummary: async () => notes,
        cwd: async () => dir,
        run: async () => "done",
        emit: () => {},
        now: () => 5,
        persist: (message) => appendChannel(dir, message),
        opened,
      });
    const first = open();
    first.send("hello");
    await first.settled();
    const file = path.join(dir, CHANNEL_LOG);
    const loaded = await loadChannel(dir);
    assert.equal(loaded[0]?.text, "hello");
    assert.equal(loaded.at(-1)?.text, "done");
    assert.equal(loaded.length, first.history().length);

    await appendFile(file, "{torn\n");
    const kept = await loadChannel(dir);
    assert.equal(kept.length, loaded.length);

    const second = open(kept);
    second.send("again");
    await second.settled();
    const text = await readFile(file, "utf8");
    assert.equal(text.split("\n").filter((line) => line.includes('"hello"')).length, 1);
    const again = (await loadChannel(dir)).find((message) => message.text === "again");
    assert.equal(again?.id, String(Number(loaded.at(-1)?.id) + 1));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("roster members are copied so a caller cannot edit the channel's roster", () => {
  const { channel } = harness(async () => "ok");
  const roster: RosterMember[] = channel.roster();
  roster.pop();
  assert.equal(channel.roster().length, 5);
});

test("the rules example is not a live delegation when a reply quotes the page", async () => {
  const rules = await readFile(new URL("../../rules/SKILL.md", import.meta.url), "utf8");
  const { channel, prompts } = harness(async (turn) => turn.prompt, rules);
  channel.send("say hello");
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Lead"]);
});

test("one line addresses every named agent, and an unknown name is a notice", async () => {
  const { channel, prompts } = harness(async (turn) => {
    if (turn.member.name === "Lead" && turn.prompt.includes("user: look"))
      return "@Numerics, @Reviewer — quick opinion: is the bound enough?";
    return "yes";
  });
  channel.send("look");
  await channel.settled();
  assert.deepEqual(
    ran(prompts)
      .filter((name) => name !== "Lead")
      .slice()
      .sort(),
    ["Numerics", "Reviewer"],
  );
  const numerics = prompts.find((prompt) => prompt.startsWith("Numerics\n")) ?? "";
  const reviewer = prompts.find((prompt) => prompt.startsWith("Reviewer\n")) ?? "";
  assert.equal(numerics.includes("Message to you from Lead. Recipients: @Numerics, @Reviewer."), true);
  assert.equal(numerics.includes("Lead: quick opinion: is the bound enough?"), true);
  assert.equal(reviewer.includes("Message to you from Lead. Recipients: @Numerics, @Reviewer."), true);
  assert.equal(
    channel.history().some((message) => message.to === "Theory"),
    false,
  );
  assert.deepEqual(
    channel
      .history()
      .filter((message) => message.from === "Lead" && message.to !== "user")
      .map((message) => message.to)
      .sort(),
    ["Numerics", "Reviewer"],
  );

  const listed = harness(async () => "ok");
  listed.channel.send("@Numerics and @Reviewer check");
  await listed.channel.settled();
  assert.deepEqual(ran(listed.prompts).slice().sort(), ["Numerics", "Reviewer"]);
  assert.deepEqual(
    listed.channel
      .history()
      .filter((message) => message.from === "user")
      .map((message) => message.text),
    ["check", "check"],
  );

  const spaced = harness(async () => "ok");
  spaced.channel.send("@Numerics @Reviewer check");
  await spaced.channel.settled();
  assert.deepEqual(ran(spaced.prompts).slice().sort(), ["Numerics", "Reviewer"]);

  const missed = harness(async () => "ok");
  missed.channel.send("@Ghost why");
  await missed.channel.settled();
  assert.deepEqual(ran(missed.prompts), []);
  assert.equal(
    missed.channel.history().find((message) => message.kind === "notice")?.text,
    "No agent named @Ghost",
  );
  assert.equal(
    missed.channel.history().some((message) => message.to === "Lead" || message.to === "Theory"),
    false,
  );

  const mixed = harness(async () => "ok");
  mixed.channel.send("@Nope, @Numerics why");
  await mixed.channel.settled();
  assert.deepEqual(ran(mixed.prompts), ["Numerics"]);
  assert.equal(
    mixed.channel.history().find((message) => message.kind === "notice")?.text,
    "No agent named @Nope",
  );
  assert.equal(
    mixed.channel.history().some((message) => message.to === "Lead" || message.to === "Theory"),
    false,
  );
});

test("names listed after one @ without their own @ are not recipients, and the channel says so", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.send("@Theory Numerics, Reviewer do the math");
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Theory"]);
  assert.equal(
    channel.history().find((message) => message.kind === "notice")?.text,
    "Numerics, Reviewer did not get this: each recipient needs its own @ (@Numerics, @Reviewer).",
  );
  // A comma list after one @ is an address list: every roster name in it is woken, and the ask is the rest.
  const listed = harness(async () => "ok");
  listed.channel.send("@Numerics, Reviewer and Theory Thread: react to the two pitches");
  await listed.channel.settled();
  assert.deepEqual(ran(listed.prompts).sort(), ["Numerics", "Reviewer", "Theory"]);
  assert.equal(
    listed.channel.history().some((message) => message.kind === "notice"),
    false,
  );
  assert.equal(listed.channel.history()[0]?.text, "Thread: react to the two pitches");
  // A non-member word ends the list, so "@Theory, then go" still goes to Theory alone.
  const word = harness(async () => "ok");
  word.channel.send("@Theory, then compare notes");
  await word.channel.settled();
  assert.deepEqual(ran(word.prompts), ["Theory"]);
  assert.equal(word.channel.history()[0]?.text, "then compare notes");
  // A plain sentence that merely starts with a name is not flagged.
  const plain = harness(async () => "ok");
  plain.channel.send("@Theory Numerics said hello");
  await plain.channel.settled();
  assert.equal(
    plain.channel.history().some((message) => message.kind === "notice"),
    false,
  );
});

test("an empty mention keeps its own body, and a comma stays off the name", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.send("@Theory\n@Numerics\ndo the math");
  await channel.settled();
  const theory = prompts.find((prompt) => prompt.startsWith("Theory\n")) ?? "";
  const numerics = prompts.find((prompt) => prompt.startsWith("Numerics\n")) ?? "";
  assert.equal(theory.includes("do the math"), false);
  assert.equal(theory.includes("@Numerics"), false);
  assert.equal(numerics.includes("user: do the math"), true);

  const again = harness(async () => "ok");
  again.channel.send("@Theory, please look");
  await again.channel.settled();
  const userLine = again.channel.history().find((message) => message.from === "user");
  assert.equal(userLine?.to, "Theory");
  assert.equal(userLine?.text, "please look");
  assert.equal(again.prompts[0]?.includes("user: please look"), true);
});

test("two names that share a worktree slug are refused", () => {
  assert.throws(
    () =>
      rosterFromConfig({
        agent: [
          { name: "Lead", harness: "claude-code", coordinator: true },
          { name: "Theory_two", harness: "codex" },
          { name: "Theory-two", harness: "codex" },
        ],
      }),
    /worktree/,
  );
});

test("a user-addressed worker that throws notifies the user and does not run the coordinator", async () => {
  const { channel, prompts, events } = harness(async (turn) => {
    if (turn.member.name === "Theory") throw new Error("adapter down");
    return "noted";
  });
  channel.send("@Theory\ncheck");
  await channel.settled();
  assert.equal(
    channel
      .history()
      .some(
        (message) => message.from === "channel" && message.to === "user" && message.text === "adapter down",
      ),
    true,
  );
  assert.equal(
    channel.history().some((message) => message.to === "Lead"),
    false,
  );
  assert.equal(ran(prompts).includes("Lead"), false);
  assert.equal(
    events.some((event) => event.kind === "hop"),
    false,
  );
});

test("a delegated worker that throws is reported to the coordinator and counts as a hop", async () => {
  const { channel, prompts, trace, events } = harness(async (turn) => {
    if (turn.member.name === "Theory") throw new Error("adapter down");
    if (turn.prompt.includes("user: check")) return "@Theory\ncheck";
    return "noted";
  });
  channel.send("check");
  await channel.settled();
  const report = channel.history().find((message) => message.to === "Lead" && message.kind === "report");
  assert.equal(report?.from, "Theory");
  assert.equal(report?.text, "adapter down");
  assert.equal(
    prompts.some((prompt) => prompt.startsWith("Lead\n") && prompt.includes("adapter down")),
    true,
  );
  assert.equal(
    trace.events.some((event) => event.kind === "error" && event.message === "adapter down"),
    true,
  );
  assert.equal(
    events.some((event) => event.kind === "hop" && event.hops === 2 && event.waiting === false),
    true,
  );
});

test("text before an @ line is posted to the user, and the task still runs", async () => {
  let tasked = false;
  const { channel } = harness(async (turn) => {
    if (turn.member.name === "Lead" && !tasked) {
      tasked = true;
      return "The bound holds.\n@Theory\nCheck it.\ndone-when: noted";
    }
    return "ok";
  });
  channel.send("go");
  await channel.settled();
  const preamble = channel.history().find((message) => message.text === "The bound holds.");
  assert.equal(preamble?.from, "Lead");
  assert.equal(preamble?.to, "user");
  assert.equal(preamble?.kind, "say");
  const task = channel.history().find((message) => message.to === "Theory");
  assert.equal(task?.text, "Check it.");
  assert.equal(task?.doneWhen, "noted");
});

test("an idle send does not announce an empty queue, and a real wait clears at zero", async () => {
  const idle = harness(async () => "ok");
  idle.channel.send("hello");
  await idle.channel.settled();
  assert.equal(
    idle.events.some((event) => event.kind === "queue"),
    false,
  );

  let release: () => void = () => {};
  let started: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const working = new Promise<void>((resolve) => {
    started = resolve;
  });
  const busy = harness(async (turn) => {
    if (turn.prompt.includes("user: first")) {
      started();
      await gate;
    }
    return "ok";
  });
  busy.channel.send("first");
  await working;
  busy.channel.send("second");
  assert.equal(
    busy.events.some((event) => event.kind === "queue" && event.waiting === 1),
    true,
  );
  release();
  await busy.channel.settled();
  assert.equal(
    busy.events.some((event) => event.kind === "queue" && event.agent === "Lead" && event.waiting === 0),
    true,
  );
});

test("words before the first @ stay on the channel, addressed to the coordinator", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.send("hello\n@Theory check");
  await channel.settled();
  const theory = prompts.find((prompt) => prompt.startsWith("Theory\n")) ?? "";
  const lead = prompts.find((prompt) => prompt.startsWith("Lead\n")) ?? "";
  assert.equal(theory.includes("user: check"), true);
  assert.equal(theory.includes("hello"), false);
  assert.equal(lead.includes("user: hello"), true);
  assert.equal(
    channel.history().some((message) => message.from === "user" && message.text === "hello"),
    true,
  );
});

test("two @ lines for one agent are one turn", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.send("@Theory\nalpha\n@Theory\nbeta");
  await channel.settled();
  const turns = prompts.filter((prompt) => prompt.startsWith("Theory\n"));
  assert.equal(turns.length, 1);
  assert.equal(turns[0]?.includes("user: alpha"), true);
  assert.equal(turns[0]?.includes("user: beta"), true);
});

test("a CRLF mention still routes", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.send("@Theory\r\ncheck");
  await channel.settled();
  const userLine = channel.history().find((message) => message.from === "user");
  assert.equal(userLine?.to, "Theory");
  assert.equal(userLine?.text, "check");
  assert.equal(prompts[0]?.includes("user: check"), true);
});

test("a hop-capped line is not delivered on the next turn", async () => {
  const { channel, prompts } = harness(async (turn) => {
    if (turn.prompt.includes("user: ping")) return "ok";
    if (turn.member.name === "Lead") return "@Theory\nagain";
    return "@Lead\nagain";
  });
  channel.send("go");
  await channel.settled();
  channel.send("@Theory\nping");
  await channel.settled();
  const last = prompts.filter((prompt) => prompt.startsWith("Theory\n")).at(-1) ?? "";
  assert.equal(last.includes("user: ping"), true);
  assert.equal(last.includes("Lead: again"), false);
});

test("a restarted session replays only the recent tail", async () => {
  const opened = Array.from({ length: 50 }, (_, index) => ({
    id: String(index + 1),
    from: "user" as const,
    to: "Lead",
    kind: "say" as const,
    text: `old-${index + 1}`,
    time: 0,
  }));
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => notes,
    cwd: async () => "/project",
    run: async (turn) => {
      prompts.push(turn.prompt);
      return "ok";
    },
    emit: () => {},
    opened,
  });
  channel.send("fresh");
  await channel.settled();
  const lines = (prompts[0] ?? "").split("\n");
  assert.equal(lines.includes("user: old-50"), true);
  assert.equal(lines.includes("user: fresh"), true);
  assert.equal(lines.includes("user: old-1"), false);
});

test("the summary is inlined again when it changes", async () => {
  let body = "gamma is 0.2";
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => body,
    cwd: async () => "/project",
    run: async (turn) => {
      prompts.push(turn.prompt);
      return "ok";
    },
    emit: () => {},
  });
  channel.send("one");
  await channel.settled();
  channel.send("two");
  await channel.settled();
  assert.equal(prompts[1]?.includes("Project summary"), false);
  body = "gamma is 0.4";
  channel.send("three");
  await channel.settled();
  assert.equal(prompts[2]?.includes("gamma is 0.4"), true);
  assert.equal(prompts[2]?.includes("You are Lead"), false);
});

test("hop state is dropped once the channel is idle", async () => {
  const { channel } = harness(async (turn) => {
    if (turn.member.name === "Lead") return "@Theory\nagain";
    return "@Lead\nagain";
  });
  channel.send("go");
  await channel.settled();
  const hops = (channel as unknown as { hops: { size: number } }).hops;
  const capped = (channel as unknown as { capped: { size: number } }).capped;
  assert.equal(hops.size, 0);
  assert.equal(capped.size, 0);
});

test("staged files are named in the prompt of each addressed member", async () => {
  const { channel, prompts } = harness(async () => "done");
  const file = {
    name: "plot.png",
    bytes: 4,
    mime: "image/png",
    role: "image" as const,
    path: ".lilac/attachments/ab-plot.png",
  };
  channel.send("@Theory\ncheck\n@Numerics\ntoo", [file]);
  await channel.settled();
  const theory = prompts.find((prompt) => prompt.startsWith("Theory"));
  const numerics = prompts.find((prompt) => prompt.startsWith("Numerics"));
  const lead = prompts.find((prompt) => prompt.startsWith("Lead"));
  assert.match(theory ?? "", /\.lilac\/attachments\/ab-plot\.png/);
  assert.match(numerics ?? "", /\.lilac\/attachments\/ab-plot\.png/);
  assert.equal(lead, undefined);
});

test("worker checkouts are made on a member's first turn, not when the channel opens", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-"));
  const agents = path.join(dir, ".lilac", "worktrees", "agents");
  const exists = (slug: string) =>
    readFile(path.join(agents, slug, "NOTES.md"), "utf8").then(
      () => true,
      () => false,
    );
  try {
    await writeFile(path.join(dir, "NOTES.md"), "notes\n");
    const repo = await openRepo(dir);
    await ensureRootCommit(repo, "init");
    const channel = new Channel({
      roster: rosterFromConfig({}),
      trace: new Trace(),
      readSummary: async () => notes,
      cwd: (member) => (member.coordinator ? Promise.resolve(dir) : ensureAgentWorktree(repo, member.name)),
      // Lead hands the work to Theory only.
      run: async (turn) =>
        turn.member.name === "Lead" && turn.prompt.includes("user: go") ? "@Theory\nplease" : "ok",
      emit: () => {},
      now: () => 0,
    });
    // Four members, no turn yet: no checkout for anyone.
    assert.deepEqual(
      [await exists("theory"), await exists("numerics"), await exists("reviewer")],
      [false, false, false],
    );

    channel.send("go");
    await channel.settled();
    // Only the member who took a turn got one.
    assert.deepEqual(
      [await exists("theory"), await exists("numerics"), await exists("reviewer")],
      [true, false, false],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("central layout posts a quiet note when a worker cannot reach another, and does not wake them", async () => {
  const { channel, prompts } = harness(async () => "@Numerics\nnope");
  channel.send("@Theory\ncheck");
  await channel.settled();
  assert.equal(ran(prompts).includes("Numerics"), false);
  const note = channel.history().find((message) => message.kind === "notice");
  assert.equal(note?.text, "Theory can't reach Numerics in this layout");
  assert.equal(note?.to, "user");
  const reply = channel.history().find((message) => message.from === "Theory");
  assert.equal(reply?.to, "user");
});

test("a message with no @ still runs Lead when the layout is a mesh", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.setTopology({ mode: "full", links: [] });
  channel.send("hello");
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Lead"]);
});

test("full layout delivers a worker @ and wakes that agent", async () => {
  const { channel, prompts } = harness(async (turn) => {
    if (turn.member.name === "Theory") return "@Numerics\ncheck the step";
    return "ok";
  });
  channel.setTopology({ mode: "full", links: [] });
  channel.send("@Theory\ngo");
  await channel.settled();
  assert.equal(ran(prompts).includes("Numerics"), true);
  const ask = channel.history().find((message) => message.from === "Theory" && message.to === "Numerics");
  assert.equal(ask?.text, "check the step");
  assert.equal(
    channel.history().some((message) => message.kind === "notice"),
    false,
  );
});

test("a custom directed link is one way", async () => {
  const allowed = harness(async (turn) => (turn.member.name === "Theory" ? "@Numerics\nping" : "pong"));
  allowed.channel.setTopology({
    mode: "custom",
    links: [{ from: "Theory", to: "Numerics", directed: true }],
  });
  allowed.channel.send("@Theory\ngo");
  await allowed.channel.settled();
  assert.equal(ran(allowed.prompts).includes("Numerics"), true);

  const blocked = harness(async (turn) => (turn.member.name === "Numerics" ? "@Theory\nback" : "ok"));
  blocked.channel.setTopology({
    mode: "custom",
    links: [{ from: "Theory", to: "Numerics", directed: true }],
  });
  blocked.channel.send("@Numerics\ngo");
  await blocked.channel.settled();
  assert.equal(ran(blocked.prompts).includes("Theory"), false);
  assert.equal(
    blocked.channel.history().find((message) => message.kind === "notice")?.text,
    "Numerics can't reach Theory in this layout",
  );
});

test("the user can still @ a worker the layout would hide from other workers", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.setTopology({ mode: "custom", links: [] });
  channel.send("@Numerics\nhello");
  await channel.settled();
  assert.deepEqual(ran(prompts), ["Numerics"]);
});

test("the first prompt lists who this agent may address, and a layout change rebuilds that intro", async () => {
  const { channel, prompts } = harness(async () => "ok");
  channel.send("@Theory\nhi");
  await channel.settled();
  const theory = prompts.find((prompt) => prompt.startsWith("Theory\n")) ?? "";
  assert.equal(theory.includes("You may address: @Lead."), true);
  channel.setTopology({ mode: "custom", links: [{ from: "Theory", to: "Numerics" }] });
  channel.send("@Theory\nagain");
  await channel.settled();
  const again = prompts.filter((prompt) => prompt.startsWith("Theory\n")).at(-1) ?? "";
  assert.equal(again.includes("You may address: @Numerics."), true);
  assert.equal(again.includes("You are Theory (Theory). Coordinator: Lead."), true);
  channel.send("@Theory\nthird");
  await channel.settled();
  const third = prompts.filter((prompt) => prompt.startsWith("Theory\n")).at(-1) ?? "";
  assert.equal(third.includes("You are Theory"), false);
  assert.equal(third.includes("You may address"), false);
});

test("while agents still work on a request, the coordinator's plain reply is status unless it asks the user", async () => {
  for (const [interim, kind] of [
    ["Numerics replied, Reviewer has not yet", "status"],
    ["Should Reviewer also check the bounds?", "say"],
  ] as const) {
    let finishReviewer = () => {};
    const reviewer = new Promise<void>((resolve) => {
      finishReviewer = resolve;
    });
    const { channel, prompts } = harness(async ({ member, prompt }) => {
      if (member.name === "Lead" && prompt.includes("check the fit"))
        return "@Numerics @Reviewer\ncheck the fit";
      if (member.name === "Numerics") return "fit is fine";
      if (member.name === "Reviewer") {
        await reviewer;
        return "no issues";
      }
      if (prompt.includes("fit is fine")) {
        // Reviewer finishes only after this interim reply is routed.
        setTimeout(finishReviewer, 0);
        return interim;
      }
      return "The fit holds.";
    });
    channel.send("check the fit");
    await channel.settled();
    const fromLead = channel.history().filter((line) => line.from === "Lead" && line.to === "user");
    assert.deepEqual(
      fromLead.map((line) => [line.text, line.kind]),
      [
        [interim, kind],
        ["The fit holds.", "say"],
      ],
    );
    // The coordinator is told who it is still waiting on, so it can stay quiet.
    const report =
      prompts.find((prompt) => prompt.startsWith("Lead") && prompt.includes("fit is fine")) ?? "";
    assert.match(report, /Still working on this request: Reviewer\./);
  }
});

test("a log with non-numeric ids loads, folds threads, and a dream prunes by position", async () => {
  const line = (id: string, fields: Partial<ChannelMessage>): ChannelMessage => ({
    id,
    from: "user",
    to: "Lead",
    kind: "say",
    text: "",
    time: 0,
    ...fields,
  });
  const opened = [
    line("a.1", { text: "old question" }),
    line("b.1", { from: "Lead", to: "user", text: "old answer" }),
    line("a.2", {
      from: "Lead",
      kind: "thread",
      thread: "fit",
      threadStatus: "open",
      audience: ["Lead", "Theory"],
      text: "fit review",
    }),
  ];
  const prompts: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => notes,
    cwd: async () => "/project",
    run: async (turn) => {
      prompts.push(turn.prompt);
      return "ok";
    },
    emit: () => {},
    opened,
  });
  assert.deepEqual(
    foldThreads(channel.history()).map((thread) => thread.id),
    ["fit"],
  );
  channel.send("first");
  await channel.settled();
  assert.equal(prompts[0]?.includes("user: old question"), true);

  channel.pruneContext("Lead");
  channel.send("second");
  await channel.settled();
  const after = prompts.at(-1) ?? "";
  assert.equal(after.includes("user: second"), true);
  assert.equal(after.includes("user: old question"), false);
  assert.equal(after.includes("user: first"), false);
});

test("importing lines written elsewhere appends and saves them once, shows them, and starts no turn", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-import-"));
  try {
    const prompts: string[] = [];
    const events: ChannelEvent[] = [];
    const channel = new Channel({
      roster: rosterFromConfig({}),
      trace: new Trace(),
      readSummary: async () => notes,
      cwd: async () => "/project",
      run: async (turn) => {
        prompts.push(turn.prompt);
        return "ok";
      },
      emit: (event) => events.push(event),
      persist: (message) => appendChannel(dir, message),
    });
    const remote = (id: string, text: string): ChannelMessage => ({
      id,
      from: "user",
      to: "Theory",
      kind: "say",
      text,
      time: 5,
    });
    const lines = [remote("gpu.1", "run the sweep"), remote("gpu.2", "then plot it"), remote("gpu.1", "dup")];

    assert.deepEqual(
      channel.importLines(lines).map((message) => message.id),
      ["gpu.1", "gpu.2"],
    );
    const once = channel.history();
    assert.deepEqual(channel.importLines(lines), []);
    assert.deepEqual(channel.history(), once);

    await channel.settled();
    assert.deepEqual(await loadChannel(dir), once);
    assert.deepEqual(
      events.flatMap((event) => (event.kind === "message" ? [event.message.id] : [])),
      ["gpu.1", "gpu.2"],
    );
    assert.deepEqual(prompts, []);

    // A numeric id from elsewhere never collides with the next id this machine mints.
    channel.importLines([remote("9", "from far away")]);
    assert.equal(channel.send("local").id, "10");
    await channel.settled();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("turn hooks run around a turn, and a failing hook is a notice that does not fail the turn", async () => {
  const order: string[] = [];
  const channel = new Channel({
    roster: rosterFromConfig({}),
    trace: new Trace(),
    readSummary: async () => notes,
    cwd: async () => "/project",
    run: async (turn) => {
      order.push(`run ${turn.member.name}`);
      return "ok";
    },
    emit: () => {},
    now: () => 0,
    turnHooks: {
      before: async (member) => void order.push(`before ${member.name}`),
      after: async (member) => {
        order.push(`after ${member.name}`);
        if (!member.coordinator) throw new Error("no git remote");
        return undefined;
      },
    },
  });
  channel.send("@Theory\nhello");
  await channel.settled();
  assert.deepEqual(order, ["before Theory", "run Theory", "after Theory"]);
  assert.ok(
    channel.history().some((message) => message.kind === "notice" && message.text === "no git remote"),
  );
  assert.ok(channel.history().some((message) => message.from === "Theory" && message.text === "ok"));
});
