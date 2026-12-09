import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "smol-toml";
import type { AgentConfig } from "../agents/registry.js";
import type { ProjectConfig } from "../project.js";
import type { ChannelEvent, ChannelMessage } from "../protocol.js";
import { ensureRootCommit, openRepo } from "../research/git.js";
import { connectCore } from "../rpc-client.js";
import { ensureRules, RULES_FILE, readRules } from "../rules/rules.js";
import type { Handlers } from "../server.js";
import { startServer } from "../server.js";
import { Trace } from "../trace.js";
import { Channel } from "./engine.js";
import { appendChannel, loadChannel } from "./log.js";
import { rosterFromConfig } from "./roster.js";
import { openChannelSessions } from "./run.js";
import { ensureAgentWorktree } from "./worktrees.js";

/**
 * The whole channel over the real WebSocket RPC, with a local ACP process instead of a model.
 * Roster, rules, worktrees, lanes, and the hop cap are the ones `lilac chat` uses.
 */

const ROSTER = `
[[agent]]
name = "Lead"
role = "Coordinator"
harness = "claude-code"
coordinator = true

[[agent]]
name = "Theory"
role = "Theory"
harness = "codex"

[[agent]]
name = "Numerics"
role = "Numerics"
harness = "opencode"
`;

function fakeSpec(member: string, dir: string): AgentConfig {
  const adapter = fileURLToPath(new URL("./fake-adapter.ts", import.meta.url));
  const tsx = fileURLToPath(new URL("../../node_modules/tsx/dist/cli.mjs", import.meta.url));
  return {
    command: process.execPath,
    args: [tsx, adapter],
    env: { ELECTRON_RUN_AS_NODE: "1", LILAC_FAKE_NAME: member, LILAC_FAKE_DIR: dir },
  };
}

function shape(message: ChannelMessage) {
  return {
    from: message.from,
    to: message.to,
    kind: message.kind,
    text: message.text,
    ...(message.doneWhen ? { doneWhen: message.doneWhen } : {}),
  };
}

async function waitFor(file: string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (
      await stat(file).then(
        () => true,
        () => false,
      )
    )
      return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`timed out waiting for ${path.basename(file)}`);
}

test("a fake adapter runs the channel over the core RPC", { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "lilac-channel-e2e-"));
  const repo = await openRepo(dir);
  const notes = path.join(repo.root, "NOTES.md");
  await writeFile(path.join(repo.root, "lilac.toml"), ROSTER);
  await writeFile(notes, "gamma is 0.2\n");
  await ensureRules(repo.root);
  await ensureRootCommit(repo, "init");

  const roster = rosterFromConfig(parse(ROSTER) as ProjectConfig);
  const trace = new Trace();
  const sessions = openChannelSessions({
    demo: false,
    trace,
    env: {},
    // No CLI login probe. The adapter is local and has no provider key.
    planLogins: async () => [],
    agents: {
      claude: fakeSpec("Lead", dir),
      codex: fakeSpec("Theory", dir),
      opencode: fakeSpec("Numerics", dir),
    },
    readRules: () => readRules(repo.root),
    mcpServers: () => [],
    onPermission: async () => ({ outcome: "cancelled" }),
  });
  let channel: Channel;
  const server = startServer(
    {
      health: () => ({ pid: process.pid, project: repo.root, protocol: 1 }),
      "agents/roster": () => channel.roster(),
      "channel/history": () => channel.history(),
      "channel/send": ({ text }: { text: string }) => ({ ...channel.send(text), files: [] }),
      "channel/settled": async () => {
        await channel.settled();
        return null;
      },
    } as Partial<Handlers> as Handlers,
    0,
  );
  channel = new Channel({
    roster,
    trace,
    readSummary: () => readFile(notes, "utf8").catch(() => ""),
    readRules: () => readRules(repo.root),
    files: { rules: path.join(repo.root, RULES_FILE) },
    cwd: (member) =>
      member.coordinator ? Promise.resolve(repo.root) : ensureAgentWorktree(repo, member.name),
    run: (turn) => sessions.run(turn),
    emit: (event) => server.notify("channel/event", event),
    persist: (message) => appendChannel(repo.root, message),
  });
  const url = await server.listening;
  const client = await connectCore(url);
  const events: ChannelEvent[] = [];
  client.on("channel/event", (event) => events.push(event));

  const seen = { n: 0 };
  async function step(text: string) {
    await client.call("channel/send", { text });
    await client.call("channel/settled");
    const history = await client.call("channel/history");
    const added = history.slice(seen.n).map(shape);
    seen.n = history.length;
    return added;
  }

  try {
    assert.deepEqual(await step("status"), [
      { from: "user", to: "Lead", kind: "say", text: "status" },
      { from: "Lead", to: "user", kind: "say", text: "all quiet" },
    ]);
    assert.equal(
      events.some((event) => event.kind === "queue"),
      false,
    );

    assert.deepEqual(await step("check the bound"), [
      { from: "user", to: "Lead", kind: "say", text: "check the bound" },
      {
        from: "Lead",
        to: "Theory",
        kind: "task",
        text: "Derive it.",
        doneWhen: "NOTES.md states it.",
      },
      { from: "Theory", to: "Lead", kind: "report", text: "@Lead\nThe bound holds." },
      { from: "Lead", to: "user", kind: "say", text: "The bound holds." },
    ]);
    const checkouts = (await readFile(path.join(dir, "sessions"), "utf8")).trim().split("\n");
    assert.deepEqual(checkouts, [
      `Lead\t${repo.root}`,
      `Theory\t${path.join(repo.root, ".lilac", "worktrees", "agents", "theory")}`,
    ]);

    assert.deepEqual(await step("@Theory\nask numerics"), [
      { from: "user", to: "Theory", kind: "say", text: "ask numerics" },
      // Central layout: Theory may @ Lead only. The line stays with the user, and Numerics is not woken.
      {
        from: "channel",
        to: "user",
        kind: "notice",
        text: "Theory can't reach Numerics in this layout",
      },
      { from: "Theory", to: "user", kind: "say", text: "@Numerics\nnope" },
    ]);

    const pingsBefore = (await readFile(path.join(dir, "turns"), "utf8"))
      .split("\n")
      .filter((line) => line.startsWith("Theory\t") && line.includes("ping")).length;
    const loop = await step("loop");
    const pingsAfter = (await readFile(path.join(dir, "turns"), "utf8"))
      .split("\n")
      .filter((line) => line.startsWith("Theory\t") && line.includes("ping")).length;
    const theoryRuns = pingsAfter - pingsBefore;
    const sentToTheory = loop.filter(
      (message) => message.from === "Lead" && message.to === "Theory" && message.text === "ping",
    );
    assert.equal(sentToTheory.length, theoryRuns + 1);
    assert.equal(loop.filter((message) => message.kind === "notice").length, 1);
    assert.deepEqual(loop.at(-1), {
      from: "channel",
      to: "user",
      kind: "notice",
      text: "waiting for you",
    });
    assert.equal(
      events.some((event) => event.kind === "hop" && event.waiting && event.hops === event.cap),
      true,
    );

    await client.call("channel/send", { text: "hold" });
    await waitFor(path.join(dir, "Lead.holding"));
    await client.call("channel/send", { text: "second" });
    const queued = Date.now() + 10_000;
    while (!events.some((event) => event.kind === "queue" && event.agent === "Lead" && event.waiting === 1)) {
      if (Date.now() > queued) throw new Error("Lead did not queue the second message");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await writeFile(path.join(dir, "Lead.release"), "1");
    await client.call("channel/settled");
    const history = await client.call("channel/history");
    assert.deepEqual(history.slice(seen.n).map(shape), [
      { from: "user", to: "Lead", kind: "say", text: "hold" },
      { from: "user", to: "Lead", kind: "say", text: "second" },
      { from: "Lead", to: "user", kind: "say", text: "held" },
      { from: "Lead", to: "user", kind: "say", text: "ran second" },
    ]);
    assert.equal(
      events.some((event) => event.kind === "queue" && event.agent === "Lead" && event.waiting === 0),
      true,
    );
    const checkoutsAfter = (await readFile(path.join(dir, "sessions"), "utf8")).trim().split("\n");
    assert.equal(
      checkoutsAfter.some((line) => line.startsWith("Numerics\t")),
      false,
    );
    assert.deepEqual((await loadChannel(repo.root)).map(shape), history.map(shape));
  } finally {
    await sessions.close();
    client.close();
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
